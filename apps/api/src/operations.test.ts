import {describe,it,expect,vi,afterEach} from 'vitest';
import {generateKeyPairSync,sign} from 'node:crypto';
import {authenticateSNS} from './modules/sns';
import {SesWebhooksController} from './modules/webhooks.module';
import {warnings,ReportController} from './modules/report.controller';
import {CreateCampaignSchema} from '@mailforge/shared';
import {WorkspaceGuard} from './common/workspace.guard';

const id='00000000-0000-4000-8000-000000000001';
const member={workspaceId:id,id,role:'executive'};
const topic='arn:aws:sns:us-east-1:123456789012:replies';
function signed(){
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const raw='From: A <a@example.com>\r\nTo: box@example.com\r\nIn-Reply-To: <abc@email.amazonses.com>\r\nSubject: Hello\r\n\r\nA reply';
  const Message=JSON.stringify({notificationType:'Received',mail:{messageId:'inbound'},receipt:{recipients:['box@example.com'],action:{encoding:'Base64'}},content:Buffer.from(raw).toString('base64')});
  const Timestamp=new Date().toISOString();
  const canonical=['Message',Message,'MessageId',id,'Timestamp',Timestamp,'TopicArn',topic,'Type','Notification',''].join('\n');
  vi.stubEnv('SES_TOPIC_WORKSPACES',JSON.stringify({[topic]:id}));
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(publicKey.export({type:'spki',format:'pem'}))));
  return {Message,Timestamp,Type:'Notification',TopicArn:topic,MessageId:id,SignatureVersion:'2',
    SigningCertURL:'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-'+Date.now()+'.pem',
    Signature:sign('RSA-SHA256',Buffer.from(canonical),privateKey).toString('base64')};
}
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
describe('Mail operations',()=>{
  it('accepts signed SES MIME and resolves a provider reference in the bound workspace',async()=>{
    const query=vi.fn().mockResolvedValue({rows:[{sender_id:id,message_id_header:'<mf-test>'}]});
    const add=vi.fn();
    await new SesWebhooksController({pool:{query},redis:{del:vi.fn()},queues:{replySync:{add}}} as never).receiveSns(signed());
    expect(query.mock.calls[0]?.[1]).toEqual([id,'a@example.com',['box@example.com'],['<abc@email.amazonses.com>'],['abc']]);
    expect(add.mock.calls[0]?.[1]).toMatchObject({workspaceId:id,inReplyTo:'<mf-test>',bodyText:'A reply'});
  });
  it('rejects changed messages and unrelated topics',async()=>{
    const envelope=signed();
    await expect(authenticateSNS({...envelope,TopicArn:topic+'other'})).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    await expect(authenticateSNS({...envelope,Message:'{}'})).rejects.toThrow();
  });
  it('keeps admin reports and resource grants private',async()=>{
    const guard=new WorkspaceGuard({resolveMember:async()=>member} as never);
    for(const path of ['analytics/performance','senders','campaigns/resources/grant','leads/export/csv','unibox/qualified-leads']){
      const req={method:path.endsWith('grant')?'POST':'GET',path:'/api/v1/'+path,headers:{cookie:'dummy'},get:()=>undefined};
      await expect(guard.canActivate({switchToHttp:()=>({getRequest:()=>req,getResponse:()=>({setHeader:vi.fn()})})} as never)).rejects.toThrow();
    }
    await expect(new ReportController({} as never).report(member,{})).rejects.toThrow();
  });
  it('uses only authenticated workspace and selected employee for reports',async()=>{
    const query=vi.fn().mockResolvedValue({rows:[]});
    await new ReportController({pool:{query}} as never).report({...member,role:'admin',selectedExecutiveId:id},{workspaceId:'other',days:30});
    expect(query.mock.calls[0]?.[1]).toEqual([id,id,30]);
  });
  it('reports missing DNS records and a stale mailbox without exposing credentials',async()=>{
    const infra={pool:{query:async()=>({rows:[{id,email:'sender@example.com',provider:'smtp'}]})},
      redis:{mget:async()=>[JSON.stringify({checkedAt:new Date().toISOString(),connection:{ok:true},dns:{hasSpf:true,hasDmarc:false,dkimSelectors:[]}}),null]}};
    const rows=await new ReportController(infra as never).health({...member,role:'owner'});
    expect(rows[0]?.alerts).toBe('Check DMARC, DKIM unconfirmed, Reply sync stale');
  });
  it('flags complaints and bounce thresholds',()=>{expect(warnings(100,2,1)).toHaveLength(2);expect(warnings(100,0,0)).toEqual([])});
  it('validates five follow-ups and rejects excess or incompatible conditions',()=>{
    const step={body:'Next',days:3,opened:true};
    const msg={email:'dummy@example.com',subject:'Subject',body:'First',follow:'Second',remaining:Array(4).fill(step)};
    const draft={name:'Dummy',senderIds:[id],messages:[msg]};
    expect(CreateCampaignSchema.safeParse(draft).success).toBe(true);
    expect(CreateCampaignSchema.safeParse({...draft,trackOpens:false}).success).toBe(false);
    expect(CreateCampaignSchema.safeParse({...draft,messages:[{...msg,remaining:Array(5).fill(step)}]}).success).toBe(false);
  });
});
