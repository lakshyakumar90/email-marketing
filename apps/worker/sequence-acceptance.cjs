// Run against an empty, migrated, disposable local database only.
const assert=require('node:assert/strict');
const url=process.env.DATABASE_URL;
assert.match(url??'',/^postgresql:\/\/[^/]+@127\.0\.0\.1:\d+\/mailforge_workflow_test_sequences$/);
const infra=require('@mailforge/db').createDbClient(url);
const sql=async(text,...params)=>(await infra.pool.query(text,params)).rows[0];
async function main(){
assert.equal((await sql('select count(*)::int as n from workspaces')).n,0);
const {id:w}=await sql("insert into workspaces(name,slug) values ('test','test') returning id");
const {id:l}=await sql("with x as (insert into contact_identities(canonical_email) values ('hello@example.com') returning id) insert into leads(workspace_id,email,identity_id) select $1,'hello@example.com',id from x returning id",w);
const {id:s}=await sql("insert into sender_accounts(workspace_id,provider,from_name,from_email,encrypted_credentials) values ($1,'smtp','test','box@example.com','dummy') returning id",w);
const svc=new (require('../api/dist/modules/campaigns.module').CampaignsService)(infra);
const payload=require('@mailforge/shared').CreateCampaignSchema.parse({name:'trial',targetAllLeads:true,senderIds:[s],messages:[{email:'hello@example.com',body:'first',subject:'hello',follow:'step1',remaining:[2,3,4,5].map(i=>({days:i,body:'step'+i,opened:i===3}))}]});
let {id}=await svc.create(w,payload);
await assert.rejects(()=>svc.findOne(w,id,'00000000-0000-4000-8000-000000000001'));
await assert.rejects(()=>svc.findOne('00000000-0000-4000-8000-000000000002',id));
const ctl=new (require('../api/dist/modules/controls.controller').ControlsController)(infra);
const user={workspaceId:w,id:w,role:'admin'};
const root=id;
const list=async()=> (await ctl.sequence(user,root,{op:'list'})).entries[0];
const edit=async(entry,messages)=>ctl.sequence(user,root,{op:'edit',email:entry.email,revision:entry.revision,messages});
const start=await list();
assert.equal(start.messages.length,5);
await edit(start,['updated',...start.messages.slice(1)]);
await assert.rejects(()=>edit(start,start.messages));
await assert.rejects(()=>ctl.sequence({...user,role:'executive'},root,{op:'stop'}));
console.log('pending edits, stale protection, isolation OK');
const opts={before:new Date().toISOString(),search:'',kind:'contacts'};
await assert.rejects(()=>ctl.cleanup({...user,role:'executive'},opts));
for(const k of ['templates','lists','imports','campaigns','contacts'])await ctl.cleanup(user,{...opts,kind:k});
await sql("insert into lists(workspace_id,name,created_at) values($1,'Temp list',now()-interval '2 days')",w);
opts.kind='lists';
const preview=await ctl.cleanup(user,opts);
assert.equal(preview.count,1);
await assert.rejects(()=>ctl.cleanup(user,{...opts,confirmation:'x'.repeat(64)}));
await ctl.cleanup(user,{...opts,confirmation:preview.confirmation});
assert.equal((await ctl.cleanup(user,opts)).count,0);
assert.equal((await sql('select count(*)::int n from cleanup_history')).n,1);
console.log('all cleanup previews and isolated delete passed');

const queue={addBulk:async()=>[]};
require.cache[require('node:module').createRequire(require.resolve('./dist/config')).resolve('bullmq')]={exports:{Queue:class{constructor(){return queue}}}};
require.cache[require.resolve('./dist/config')]={exports:{...infra,emailSendQueue:queue,bullConnection:{}}};
const {reconcileCampaigns}=require('./dist/processors/campaign-reconcile.processor');
await sql("insert into campaign_recipients(campaign_id,lead_id,sender_id,status,sent_at) values ($1,$2,$3,'sent',now())",id,l,s);
for(let i=1;i<=5;i++){
await sql("update campaigns set status='completed' where id=$1",id);
await reconcileCampaigns();
const next=await sql('select c.id,body,required_open from campaigns c join campaign_messages m on m.campaign_id=c.id where c.follow_parent=$1',id);
assert.equal(next.body,i===1?'updated':'step'+i);if(i===1){const first=await list();await edit(first,['revised',...first.messages.slice(1)]);assert.equal((await list()).messages[0],'revised')}assert.equal(next.required_open,i===3);
id=next.id;
await sql("update campaign_recipients set status='sent',sent_at=now() where campaign_id=$1",id)
}
await sql("update campaigns set status='completed' where id=$1",id);await reconcileCampaigns();
assert.equal((await sql("select count(*)::int as n from campaigns")).n,6);
console.log('five child steps passed');
const report=new (require('../api/dist/modules/report.controller').ReportController)(infra);
for(const group of ['sender','employee','campaign','provider','date']){
const rows=await report.report({workspaceId:w,role:'admin'},{group});assert.equal(rows.reduce((sum,r)=>sum+r.sent,0),6)}
console.log('report groups passed');
await sql("update campaigns set status='running' where id=$1",id);
await sql("update campaign_recipients set status='queued' where campaign_id=$1",id);
await ctl.sequence(user,root,{op:'stop'});
assert.equal((await sql('select status from campaigns where id=$1',id)).status,'cancelled');
assert.equal((await sql('select status from campaigns where id=$1',root)).status,'completed');
console.log('child cancellation with original preserved OK')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>infra.pool.end());

