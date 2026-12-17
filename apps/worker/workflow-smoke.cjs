require('reflect-metadata');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { json } = require('express');
const { QueueEvents } = require('bullmq');
const { reserveMailboxSend } = require('@mailforge/db');
const { encryptSecret, parseCsvRecords, parseLeadCsv, QUEUE_NAMES } = require('@mailforge/shared');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../api/dist/app.module');
const { provisionVerifiedCredential } = require('../api/dist/common/identity-auth');
const { hashPassword } = require('../api/dist/modules/auth.module');
const config = require('./dist/config');
const { createCsvImportWorker } = require('./dist/processors/csv-import.processor');
const { createEmailSendWorker } = require('./dist/processors/email-send.processor');

async function test() {
  assert.match(process.env.DATABASE_URL ?? '', /\/mailforge_workflow_test_(?:upgrade_)?[a-z0-9]+$/);
  assert.match(process.env.REDIS_URL ?? '', /\/14$/);
  process.env.AUTH_SMTP_HOST = '127.0.0.1';
  process.env.AUTH_SMTP_PORT = '1025';
  process.env.AUTH_SMTP_FROM = 'mailforge-auth@example.test';
  process.env.AUTH_SMTP_SECURE = 'false';
  delete process.env.AUTH_SMTP_USER;
  delete process.env.AUTH_SMTP_PASSWORD;
  let worker = createEmailSendWorker();
  let retryDns = 0;
  const imports = createCsvImportWorker({
    async resolveMx(domain) {
      if (domain === 'example.test') return [{ exchange: 'mail.example.test', priority: 10 }];
      if (domain === 'retry.example.test') {
        if (++retryDns % 3 === 0) return [{ exchange: 'mail.example.test', priority: 10 }];
        throw Object.assign(new Error('DNS timed out'), { code: 'ETIMEOUT' });
      }
      if (domain === 'temporary.example.test') throw Object.assign(new Error('DNS timed out'), { code: 'ETIMEOUT' });
      return [{ exchange: '.', priority: 0 }];
    },
  });
  const events = new QueueEvents(QUEUE_NAMES.EMAIL_SEND, { connection: config.bullConnection });
  const query = (sql, args) => config.pool.query(sql, args);
  const one = async (sql, args) => (await query(sql, args)).rows[0];
  let app;
  let delayedId;
  try {
    worker.on('error', error => console.error('Email worker:', error.message));
    imports.on('error', error => console.error('CSV worker:', error.message));
    events.on('error', error => console.error('Queue events:', error.message));
    await Promise.all([events.waitUntilReady(), worker.waitUntilReady(), imports.waitUntilReady()]);
    const run = randomUUID().slice(0, 8);
    const { id: workspaceId } = await one('insert into workspaces(name,slug) values($1,$1) returning id', [run]);
    const email = 'admin-' + run + '@example.test';
    const password = randomUUID();
    const admin = await one("insert into users(workspace_id,email,name,role,password_hash) values($1,$2,'Smoke test','admin',$3) returning id,email,name", [workspaceId,email,hashPassword(password)]);
    await config.db.transaction(tx => provisionVerifiedCredential(tx, admin, password));
    const credentials = encryptSecret(JSON.stringify({ host: '127.0.0.1', port: 1025, secure: false }), config.WORKER_ENV.encryptionKey);
    const senders = [];
    for (const name of ['first','second']) {
      senders.push(await one("insert into sender_accounts(workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled) values($1,'smtp',$2,$3,$4,1,false) returning id", [workspaceId,name,name+'-'+run+'@example.test',credentials]));
    }
    const [first, second] = senders;
    const racing = await Promise.all(Array.from({ length: 8 }, (_, i) => reserveMailboxSend(config.db, first.id, run + '-' + i, 1)));
    assert.equal(racing.filter(r => r.state === 'reserved').length, 1);
    assert.equal(racing.filter(r => r.state === 'waiting').length, 7);
    const quotas = await Promise.all([5, 10, 15].map(async limit => {
      const mailbox = await one("insert into sender_accounts(workspace_id,provider,from_name,from_email,encrypted_credentials,daily_limit,warmup_enabled) values($1,'smtp',$2,$3,$4,$5,false) returning id",
        [workspaceId,'Quota test',`quota-${limit}-${run}@example.test`,credentials,limit]);
      const results = await Promise.all(Array.from({ length: limit + 5 }, (_, index) =>
        reserveMailboxSend(config.db, mailbox.id, `${run}-${limit}-${index}`, limit),
      ));
      return results.filter(result => result.state === 'reserved').length;
    }));
    assert.deepEqual(quotas,[5,10,15]);
    const address = 'lead-' + run + '@example.test';
    const lead = await one('insert into leads(workspace_id,email) values($1,$2) returning id', [workspaceId,address]);
    const template = await one("insert into templates(workspace_id,name,subject,html_content) values($1,$2,$2,'<p>Smoke test</p>') returning id", [workspaceId,run+' campaign']);
    const campaign = await one("insert into campaigns(workspace_id,template_id,name,sender_ids,status,total_recipients,track_opens,track_clicks,enable_honeypot) values($1,$2,$3,$4,'running',1,false,false,false) returning id", [workspaceId,template.id,run,JSON.stringify([first.id,second.id])]);
    const recipient = await one('insert into campaign_recipients(campaign_id,lead_id,sender_id) values($1,$2,$3) returning id', [campaign.id,lead.id,first.id]);
    const job = await config.emailSendQueue.add('send-email', { workspaceId, campaignId: campaign.id, recipientId: recipient.id });
    await job.waitUntilFinished(events, 15000);
    const sent = await one('select sender_id,status from campaign_recipients where id=$1',[recipient.id]);
    assert.deepEqual(sent, { sender_id: second.id, status: 'sent' });
    await query("update mailbox_send_ledger set reserved_at=now()-interval '25 hours' where sender_id=$1", [first.id]);
    const reply = await one("insert into replies(workspace_id,lead_id,campaign_id,sender_id,from_email,subject,body_text) values($1,$2,$3,$4,$5,$6,'Smoke test') returning id", [workspaceId,lead.id,campaign.id,first.id,address,run+' reply']);
    app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
    app.use('/api/v1/leads/import/csv', json({ limit: '32mb' }));
    app.use(json());
    app.setGlobalPrefix('api/v1');
    await app.listen(0,'127.0.0.1');
    const base = await app.getUrl() + '/api/v1';
    const login = await fetch(base+'/auth/login', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
    assert.equal(login.status,201,await login.clone().text());
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0], 'content-type':'application/json' };
    const other = await one('insert into workspaces(name,slug) values($1,$1) returning id', [run+'-other']);
    const hidden = await one('insert into lists(workspace_id,name) values($1,$2) returning id',[other.id,'Other workspace list']);
    const forged = await fetch(base+'/lists',{headers:{...headers,'x-workspace-id':other.id}});
    assert.equal(forged.status,200);
    assert.ok(!(await forged.json()).some(list => list.id === hidden.id));
    const executiveEmail = 'executive-' + run + '@example.test';
    const executive = await one("insert into users(workspace_id,email,name,role,password_hash) values($1,$2,'Smoke test','executive',$3) returning id,email,name",
      [workspaceId,executiveEmail,hashPassword(password)]);
    await config.db.transaction(tx => provisionVerifiedCredential(tx, executive, password));
    const secondExecutiveEmail = 'second-executive-'+run+'@example.test';
    const anotherExecutive = await one("insert into users(workspace_id,email,name,role,password_hash) values($1,$2,'Second executive','executive',$3) returning id,email,name",
      [workspaceId,secondExecutiveEmail,hashPassword(password)]);
    await config.db.transaction(tx => provisionVerifiedCredential(tx, anotherExecutive, password));
    async function executiveLogin(email) {
      const response = await fetch(base+'/auth/login', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
      assert.equal(response.status,201,await response.clone().text());
      return {...headers,cookie:response.headers.get('set-cookie').split(';')[0]};
    }
    const executiveHeaders = await executiveLogin(executiveEmail);
    const otherExecutiveHeaders = await executiveLogin(secondExecutiveEmail);
    assert.equal((await fetch(base+'/unibox/qualified-leads',{headers:executiveHeaders})).status,403);
    assert.equal((await fetch(base+'/senders',{headers:executiveHeaders})).status,403);
    assert.equal((await fetch(base+'/auth/members',{headers:executiveHeaders})).status,403);
    const route = base+'/unibox/replies/'+reply.id;
    const request = (url,method,body) => fetch(url,{method,headers,body:JSON.stringify(body)});
    const delivered = await request(route+'/respond','POST',{bodyHtml:'<p>SMTP smoke test reply</p>'});
    assert.equal(delivered.status,201,await delivered.clone().text());
    assert.equal((await delivered.json()).scheduled,false);
    const capped = await request(route+'/respond','POST',{bodyHtml:'<p>Wait for rolling quota</p>'});
    assert.equal(capped.status,201,await capped.clone().text());
    const scheduled = await capped.json();
    assert.equal(scheduled.scheduled,true);
    delayedId = scheduled.jobId;
    await query("update mailbox_send_ledger set accepted_at=now()-interval '23 hours 59 minutes 52 seconds' where sender_id=$1", [second.id]);
    const waitingCampaign = await one(
      "insert into campaigns(workspace_id,template_id,name,sender_ids,status,total_recipients,track_opens,track_clicks,enable_honeypot) values($1,$2,$3,$4,'running',1,false,false,false) returning id",
      [workspaceId,template.id,run+' wait',JSON.stringify([second.id])],
    );
    const waitingRecipient = await one('insert into campaign_recipients(campaign_id,lead_id,sender_id) values($1,$2,$3) returning id', [waitingCampaign.id,lead.id,second.id]);
    const waitingJob = await config.emailSendQueue.add('send-email', { workspaceId, campaignId: waitingCampaign.id, recipientId: waitingRecipient.id });
    const delayDeadline = Date.now() + 6000;
    while (await waitingJob.getState() !== 'delayed') {
      assert.ok(Date.now() < delayDeadline,'Campaign job did not wait for quota');
      await new Promise(resolve => setTimeout(resolve,100));
    }
    const waiting = await one('select wait_reason,next_attempt_at from campaign_recipients where id=$1',[waitingRecipient.id]);
    assert.equal(waiting.wait_reason,'mailbox_quota');
    assert.ok(waiting.next_attempt_at);
    await worker.close();
    worker = createEmailSendWorker();
    worker.on('error', error => console.error('Restarted worker:', error.message));
    await waitingJob.waitUntilFinished(events,15000);
    assert.equal((await one('select status from campaign_recipients where id=$1',[waitingRecipient.id])).status,'sent');
    const unread = await request(route,'PATCH',{isRead:false});
    assert.equal((await unread.json()).isRead,false);
    const refreshed = await fetch(base+'/unibox/replies?unreadOnly=true',{headers});
    assert.equal((await refreshed.json())[0].id,reply.id);
    const unsubscribed = await request(route,'PATCH',{category:'unsubscribe'});
    assert.equal(unsubscribed.status,200);
    const suppressed = await request(route+'/respond','POST',{bodyHtml:'<p>Must not send</p>'});
    assert.equal(suppressed.status,400);
    const list = await one('insert into lists(workspace_id,name) values($1,$2) returning id',[workspaceId,'Export scope']);
    await query('insert into list_leads(list_id,lead_id) values($1,$2)',[list.id,lead.id]);
    const templatePage = await fetch(base+'/leads?template='+encodeURIComponent(run+' campaign'),{headers});
    assert.equal(templatePage.status,200,await templatePage.clone().text());
    assert.ok((await templatePage.json()).items.some(item => item.email === address && item.lastTemplate === run+' campaign'));
    const templateCsv = await fetch(base+'/leads/import/template',{headers});
    assert.equal(templateCsv.status,200);
    assert.equal(parseLeadCsv(await templateCsv.text()).length,2);
    const exported = await fetch(base+'/leads/export/csv?listId='+list.id,{headers});
    assert.equal(exported.status,200);
    assert.deepEqual(parseLeadCsv(await exported.text()).map(row => row.email),[address]);
    const foreignExport = await fetch(base+'/leads/export/csv?listId='+hidden.id,{headers});
    assert.equal(foreignExport.status,200);
    assert.equal(parseLeadCsv(await foreignExport.text()).length,0);
    const invalid = await request(base+'/leads/import/csv/preview','POST',{csvText:'Company Name\nNo email header'});
    assert.equal(invalid.status,400);
    for (const size of process.argv.includes('--quick') ? [100] : [10000, 50000]) {
      const data = Array.from({ length: size - 6 }, (_, index) => `csv-${run}-${size}-${index}@example.test,"Company\nName",smoke`);
      data.push(data[0], ',Missing email,smoke', `${address},Suppressed,smoke`, 'null@nomail.example.test,No mail,smoke', 'wait@temporary.example.test,Temporary DNS,smoke', `retry-${size}@retry.example.test,Recovered DNS,smoke`);
      const csvText = '\ufeffemail,company,custom.source\n' + data.join('\n');
      const staging = await fetch(base+'/leads/import/csv/upload',{method:'POST',headers:{...headers,'content-type':'text/csv'},body:csvText});
      assert.equal(staging.status,201,await staging.clone().text());
      const preview = await staging.json();
      assert.equal(preview.total,size);
      const confirmation = await request(base+'/leads/import/csv','POST',{importId:preview.importId,checksum:preview.checksum});
      assert.equal(confirmation.status,201,await confirmation.clone().text());
      const { jobId } = await confirmation.json();
      const expires = Date.now() + 120000;
      for (;;) {
        const response = await fetch(base+'/leads/import/csv/'+jobId,{headers});
        const state = await response.json();
        if (state.status === 'completed') {
          assert.deepEqual(state.result,{imported:size-5,skipped:5,verificationPending:1});
          assert.equal(state.progress.processed, size);
          break;
        }
        assert.notEqual(state.status,'failed');
        assert.ok(Date.now() < expires,'CSV import did not complete');
        await new Promise(resolve => setTimeout(resolve,250));
      }
      const report = await fetch(base+'/leads/import/csv/'+jobId+'/report',{headers});
      assert.equal(report.status,200);
      const contents = await report.text();
      for (const reason of ['duplicate_in_file','missing_email','suppressed','no_mail_dns','dns_pending']) assert.ok(contents.includes(reason));
      const listing = await fetch(base+'/leads?limit=50&search=csv-'+run+'-'+size,{headers});
      assert.equal(listing.status, 200, await listing.clone().text());
      const firstPage = await listing.json();
      assert.equal(firstPage.items.length, 50);
      assert.ok(firstPage.nextCursor);
      const secondPage = await (await fetch(base+'/leads?limit=50&search=csv-'+run+'-'+size+'&cursor='+firstPage.nextCursor,{headers})).json();
      assert.ok(secondPage.items.length);
      assert.ok(secondPage.items.every(item => item.id > firstPage.nextCursor));
      const unassigned = await (await fetch(base+'/leads?limit=50&unassigned=true&status=active&search=Recovered%20DNS',{headers})).json();
      assert.ok(unassigned.items.some(item => item.email === `retry-${size}@retry.example.test`));
      const check = await one('select company,custom_fields from leads where workspace_id=$1 and email=$2',[workspaceId,`csv-${run}-${size}-0@example.test`]);
      assert.deepEqual(check,{company:'Company\nName',custom_fields:{source:'smoke'}});
    }
    const assigned = await request(base+'/leads/assign','POST',{listId:list.id,ownerId:executive.id});
    assert.equal(assigned.status,201,await assigned.clone().text());
    const mine = await fetch(base+'/leads?listId='+list.id,{headers:executiveHeaders});
    assert.deepEqual((await mine.json()).items.map(item => item.email),[address]);
    const hiddenFromPeer = await fetch(base+'/leads?listId='+list.id,{headers:otherExecutiveHeaders});
    assert.deepEqual((await hiddenFromPeer.json()).items,[]);
    const peerExport = await fetch(base+'/leads/export/csv?listId='+list.id,{headers:otherExecutiveHeaders});
    assert.equal(peerExport.status,403);
    const executiveExport = await fetch(base+'/leads/export/csv?listId='+list.id,{headers:executiveHeaders});
    assert.equal(executiveExport.status,403);
    const importPreview = await fetch(base+'/leads/import/csv/preview',{
      method:'POST',headers:executiveHeaders,body:JSON.stringify({csvText:'email\nowned-'+run+'@example.test'}),
    });
    assert.equal(importPreview.status,201,await importPreview.clone().text());
    const ownedPreview = await importPreview.json();
    const confirm = payloadHeaders => fetch(base+'/leads/import/csv',{
      method:'POST',headers:payloadHeaders,body:JSON.stringify({importId:ownedPreview.importId,checksum:ownedPreview.checksum,listIds:[list.id]}),
    });
    assert.equal((await confirm(otherExecutiveHeaders)).status,404);
    assert.equal((await confirm(executiveHeaders)).status,201);
    const expires = Date.now() + 15000;
    for (;;) {
      const ownJob = await fetch(base+'/leads/import/csv/'+ownedPreview.importId,{headers:executiveHeaders});
      const state = await ownJob.json();
      if (state.status === 'completed') { assert.equal(state.result.imported,1); break; }
      assert.notEqual(state.status,'failed');
      assert.ok(Date.now() < expires,'Executive CSV job did not complete');
      await new Promise(resolve => setTimeout(resolve,100));
    }
    assert.equal((await fetch(base+'/leads/import/csv/'+ownedPreview.importId+'/report',{headers:otherExecutiveHeaders})).status,403);
    const grant = (kind, resourceId) => request(base+'/campaigns/resources/grant','POST',{
      memberId:executive.id,kind,resourceId,enabled:true,
    });
    const createOwnedCampaign = () => fetch(base+'/campaigns',{
      method:'POST',headers:executiveHeaders,body:JSON.stringify({
        name:'Owned executive campaign',templateId:template.id,senderIds:[first.id],targetAllLeads:true,
      }),
    });
    assert.equal((await createOwnedCampaign()).status,404);
    assert.equal((await grant('sender',first.id)).status,201);
    assert.equal((await grant('template',template.id)).status,201);
    const createdCampaign = await createOwnedCampaign();
    assert.equal(createdCampaign.status,201,await createdCampaign.clone().text());
    const executiveCampaign = await createdCampaign.json();
    assert.equal((await fetch(base+'/campaigns/'+executiveCampaign.id,{headers:otherExecutiveHeaders})).status,404);
    assert.equal((await fetch(base+'/campaigns/'+executiveCampaign.id,{headers:executiveHeaders})).status,200);
    assert.equal((await fetch(base+'/unibox/replies',{headers:executiveHeaders})).status,200);
    const matchedRecipient = await one(`insert into campaign_recipients (campaign_id,lead_id,sender_id,status)
      values($1,$2,$3,'sent') returning id`,[executiveCampaign.id,lead.id,first.id]);
    const matchedReply = await one(`insert into replies
      (workspace_id,lead_id,campaign_id,recipient_id,sender_id,from_email,subject,body_text)
      values($1,$2,$3,$4,$5,$6,'Owned executive reply','Interested') returning id`,
    [workspaceId,lead.id,executiveCampaign.id,matchedRecipient.id,first.id,address]);
    const accessibleReplies = await fetch(base+'/unibox/replies',{headers:executiveHeaders});
    assert.deepEqual((await accessibleReplies.json()).map(row => row.id),[matchedReply.id]);
    const patchReply = (memberHeaders, id) => fetch(base+'/unibox/replies/'+id,{
      method:'PATCH',headers:memberHeaders,body:JSON.stringify({isRead:true}),
    });
    assert.equal((await patchReply(otherExecutiveHeaders,matchedReply.id)).status,404);
    assert.equal((await patchReply(executiveHeaders,reply.id)).status,404);
    assert.equal((await patchReply(executiveHeaders,matchedReply.id)).status,200);
    const handoff = await fetch(base+'/unibox/replies/'+matchedReply.id+'/qualify',{method:'POST',headers:executiveHeaders});
    assert.equal(handoff.status,201,await handoff.clone().text());
    const qualification = [handoff, await request(route+'/qualify','POST',{})];
    for (const response of qualification) assert.equal(response.status,201,await response.clone().text());
    assert.equal((await patchReply(executiveHeaders,matchedReply.id)).status,404);
    const executiveDetail = await fetch(base+'/campaigns/'+executiveCampaign.id,{headers:executiveHeaders});
    assert.deepEqual((await executiveDetail.json()).recipients,[]);
    const [firstPromotion, secondPromotion] = await Promise.all(qualification.map(response => response.json()));
    assert.equal(firstPromotion.id, secondPromotion.id);
    const qualified = await fetch(base+'/unibox/qualified-leads',{headers});
    assert.equal((await qualified.json()).filter(row => row.email === address).length,1);
    const qualifiedCsv = base+'/unibox/qualified-leads/export.csv';
    assert.equal((await fetch(qualifiedCsv,{headers:executiveHeaders})).status,403);
    const incomplete = await fetch(qualifiedCsv,{headers});
    assert.equal(incomplete.status,200);
    assert.ok(parseCsvRecords(await incomplete.text()).rows.some(row => row.email_address === address));
    await query(`update leads set phone=$2, company=$3, first_name=$4, custom_fields=$5 where id=$1`,
      [lead.id,'0987654321','Test Company','Test Name',JSON.stringify({address:'1 Test Street, London',time_zone:'Europe/London'})]);
    const exportedQualified = await fetch(qualifiedCsv,{headers});
    const exportedRow = parseCsvRecords(await exportedQualified.text()).rows.find(row => row.email_address === address);
    const {marked_by, marked_by_email, marked_at_utc, ...contact} = exportedRow;
    assert.ok(marked_by && marked_by_email && Date.parse(marked_at_utc));
    assert.deepEqual(contact, {
      mobile_number:'0987654321', email_address:address, name:'Test Name', business_name:'Test Company',
      website:'', address:'1 Test Street, London', time_zone:'Europe/London',
    });
    const afterQualification = await fetch(base+'/leads/export/csv?listId='+list.id,{headers:executiveHeaders});
    assert.equal(afterQualification.status,403);
    const remaining = await fetch(base+'/leads?listId='+list.id,{headers:executiveHeaders});
    assert.ok(!(await remaining.json()).items.some(row => row.email === address));
    const reversed = await request(base+'/unibox/qualified-leads/'+firstPromotion.id+'/reverse','POST',{destination:'admin-only'});
    assert.equal(reversed.status,201);
    const history = await fetch(base+'/unibox/qualified-leads/'+firstPromotion.id+'/history',{headers});
    assert.deepEqual((await history.json()).map(event => event.action),['qualified','reversed']);
    const afterReversal = await fetch(base+'/unibox/qualified-leads',{headers});
    assert.ok(!(await afterReversal.json()).some(row => row.id === firstPromotion.id));
    const manualEmail = 'manual-'+run+'@example.test';
    const chosenPassword = randomUUID();
    const manual = await request(base+'/auth/members','POST',{name:'Manual executive',email:manualEmail,password:chosenPassword});
    assert.equal(manual.status,201,await manual.clone().text());
    assert.equal(manual.headers.get('cache-control'),'no-store');
    const newExecutive = await manual.json();
    assert.equal(newExecutive.initialPassword,chosenPassword);
    const manualLogin = () => fetch(base+'/auth/login',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:manualEmail,password:newExecutive.initialPassword}),
    });
    const signedIn = await manualLogin();
    assert.equal(signedIn.status,201);
    const manualHeaders = {cookie:signedIn.headers.get('set-cookie').split(';')[0],'content-type':'application/json'};
    assert.equal((await fetch(base+'/auth/members',{method:'POST',headers:manualHeaders,body:'{}'})).status,403);
    assert.equal((await fetch(base+'/auth/members/'+newExecutive.id,{method:'PATCH',headers:manualHeaders,body:'{"disabled":true}'})).status,403);
    assert.equal((await request(base+'/auth/members/'+newExecutive.id,'PATCH',{disabled:true})).status,200);
    assert.equal((await fetch(base+'/auth/me',{headers:manualHeaders})).status,401);
    assert.equal((await manualLogin()).status,401);
    assert.equal((await request(base+'/auth/members/'+newExecutive.id,'PATCH',{disabled:false})).status,200);
    const reenabled = await manualLogin();
    assert.equal(reenabled.status,201);
    const reenabledCookie = reenabled.headers.get('set-cookie').split(';')[0];
    const replacementPassword = randomUUID();
    const resetExecutive = await request(base+'/auth/members/'+newExecutive.id+'/reset-password','POST',{password:replacementPassword});
    assert.equal(resetExecutive.status,201);
    const newPassword = (await resetExecutive.json()).initialPassword;
    assert.equal(newPassword,replacementPassword);
    assert.equal((await fetch(base+'/auth/me',{headers:{cookie:reenabledCookie}})).status,401);
    assert.equal((await manualLogin()).status,401);
    assert.equal((await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({email:manualEmail,password:newPassword})})).status,201);
    const lastAdmin = await request(base+'/auth/members/'+admin.id,'PATCH',{disabled:true});
    assert.equal(lastAdmin.status,409);
    const inviteEmail = 'invited-'+run+'@example.test';
    const invite = await request(base+'/auth/invitations','POST',{email:inviteEmail,role:'executive'});
    assert.equal(invite.status,201,await invite.clone().text());
    assert.deepEqual(await invite.json(),{ok:true});
    const mailbox = await fetch('http://127.0.0.1:8025/api/v1/search?query='+encodeURIComponent('to:'+inviteEmail));
    const invitationMessages = (await mailbox.json()).messages;
    assert.equal(invitationMessages.length,1);
    const deliveredInvite = await fetch('http://127.0.0.1:8025/api/v1/message/'+invitationMessages[0].ID);
    const html = (await deliveredInvite.json()).HTML;
    const token = html.match(/#invite=([A-Za-z0-9_-]{43})/)[1];
    const enrollment = { token, name:'Invited test admin', password };
    const accept = () => fetch(base+'/auth/accept-invitation',{
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(enrollment),
    });
    assert.equal((await accept()).status,201);
    assert.equal((await accept()).status,400);
    const invitedLogin = await fetch(base+'/auth/login',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:inviteEmail,password}),
    });
    assert.equal(invitedLogin.status,201,await invitedLogin.clone().text());
    assert.equal((await invitedLogin.json()).workspaceId,workspaceId);
    const invitedCookie = invitedLogin.headers.get('set-cookie').split(';')[0];
    const anonymousPost = (endpoint, body) => fetch(base+endpoint,{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),
    });
    const resetRequest = await anonymousPost('/auth/request-password-reset',{email:inviteEmail});
    assert.equal(resetRequest.status,201,await resetRequest.clone().text());
    const resetInbox = await fetch('http://127.0.0.1:8025/api/v1/search?query='+encodeURIComponent('to:'+inviteEmail));
    const resetMessage = (await resetInbox.json()).messages.find(message => message.Subject === 'MailForge password reset');
    assert.ok(resetMessage,'Password reset email was not delivered');
    const resetEmail = await fetch('http://127.0.0.1:8025/api/v1/message/'+resetMessage.ID);
    const resetToken = (await resetEmail.json()).HTML.match(/#reset=([A-Za-z0-9_-]+)/)[1];
    const resetBody = { token:resetToken, newPassword:randomUUID() };
    assert.equal((await anonymousPost('/auth/reset-password',resetBody)).status,201);
    assert.equal((await anonymousPost('/auth/reset-password',resetBody)).status,400);
    const priorSession = await fetch(base+'/auth/me',{headers:{cookie:invitedCookie}});
    assert.equal(priorSession.status,401);
    const refreshedLogin = await anonymousPost('/auth/login',{email:inviteEmail,password:resetBody.newPassword});
    assert.equal(refreshedLogin.status,201);
    const refreshedCookie = refreshedLogin.headers.get('set-cookie').split(';')[0];
    const invitedMember = await refreshedLogin.json();
    const disable = await request(base+'/auth/members/'+invitedMember.id,'PATCH',{disabled:true});
    assert.equal(disable.status,200);
    assert.equal((await fetch(base+'/auth/me',{headers:{cookie:refreshedCookie}})).status,401);
    assert.equal((await anonymousPost('/auth/login',{email:inviteEmail,password:resetBody.newPassword})).status,401);
    const logout = await request(base+'/auth/logout','POST',{});
    assert.equal(logout.status,201);
    const revoked = await fetch(base+'/auth/me',{headers});
    assert.equal(revoked.status,401);
    const inbox = await fetch('http://127.0.0.1:8025/api/v1/search?query='+run);
    assert.equal(inbox.status,200);
    const { messages } = await inbox.json();
    const received = messages.filter(message => message.Subject.startsWith(run) || message.Subject.startsWith('Re: '+run));
    assert.equal(received.length,3);
    const campaigns = received.filter(message => message.Subject === run + ' campaign');
    assert.equal(campaigns.length,2);
    for (const message of campaigns) {
      assert.equal(message.From.Address,'second-'+run+'@example.test');
      assert.ok(message.MessageID.includes('mf-'));
    }
    const smtpReply = received.find(message => message.Subject === 'Re: '+run+' reply');
    assert.equal(smtpReply.From.Address,'first-'+run+'@example.test');
    assert.ok(smtpReply.MessageID.includes('mf-reply-'));
    console.log('Passed quota contention, mailbox fallback, SMTP recipients and Message-IDs, worker restart, read state, unsubscribe, CSV imports and reports, scoped export, qualification, reversal, verified invitations, and password reset');
  } finally {
    if (delayedId) await config.emailSendQueue.remove(delayedId);
    await Promise.all([worker.close(), imports.close(), events.close()]);
    if (app) await app.close();
    await Promise.all([config.emailSendQueue.close(), config.warmupTickQueue.close(), config.redis.quit(), config.pool.end()]);
  }
}

test().then(() => process.exit(0), error => { console.error(error); process.exit(1); });

