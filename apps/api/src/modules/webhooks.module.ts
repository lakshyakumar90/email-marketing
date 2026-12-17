import {Body,Controller,Module,Post} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {parseInboundMime} from '@mailforge/providers';
import {InfraService} from '../common/infra.module';
import {authenticateSNS} from './sns';

@Controller('webhooks/ses')
export class SesWebhooksController {
  constructor(private readonly infra:InfraService){}
  @Post('sns')
  async receiveSns(@Body() input:unknown){
    const verified=await authenticateSNS(input);
    if(!verified)return {confirmed:true};
    const {workspace,payload:p}=verified;
    const type=p.eventType??p.notificationType;
    const mid=p.mail?.messageId;
    if(!mid || !['Received','Delivery','Complaint','Bounce'].includes(type))return {ignored:true};
    if(type==='Received'){
      if(!p.content || ['spamVerdict','virusVerdict'].some(k=>p.receipt?.[k]?.status==='FAIL'))return {ignored:true};
      const raw=Buffer.from(p.content,p.receipt?.action?.encoding==='Base64'?'base64':'utf8');
      const mail=await parseInboundMime(raw,{skipHtmlToText:false,skipImageLinks:true});
      // A signed SNS receipt of a rotating probe verifies the inbound path, not just outbound delivery.
      const probe=process.env.SES_INBOUND_PROBE_TOKEN;
      if(probe && probe.length>=32 && mail.subject==='MailForge probe '+probe){
        const destinations=(p.receipt?.recipients??[]).map((v:string)=>v.toLowerCase());
        const {rows}=await this.infra.pool.query(`SELECT id FROM sender_accounts WHERE workspace_id=$1
          AND provider='ses' AND is_active AND lower(coalesce(nullif(reply_to_email,''),from_email))=ANY($2::text[])`,[workspace,destinations]);
        for(const row of rows)await this.infra.redis.set('sync-healthy:'+row.id,new Date().toISOString(),'EX',120);
        return {probe:true};
      }
      const refs=[mail.inReplyTo,...[mail.references??[]].flat().reverse()].filter((v):v is string=>!!v).slice(0,30);
      const from=mail.from?.value[0]?.address?.toLowerCase();
      if(!from || !refs.length)return {ignored:true};
      const ids=refs.map(v=>v.replace(/^</,'').split('@')[0]);
      const dest=(p.receipt?.recipients??p.mail.destination??[]).map((v:string)=>v.toLowerCase());
      const {rows}=await this.infra.pool.query(`
        SELECT r.message_id_header,r.sender_id FROM campaign_recipients r
        JOIN campaigns c ON c.id=r.campaign_id JOIN leads l ON l.id=r.lead_id AND l.workspace_id=c.workspace_id
        JOIN sender_accounts s ON s.id=r.sender_id AND s.workspace_id=c.workspace_id
        WHERE c.workspace_id=$1 AND s.provider='ses' AND lower(l.email)=$2
        AND lower(coalesce(nullif(s.reply_to_email,''),s.from_email))=ANY($3::text[])
        AND (r.message_id_header=ANY($4::text[]) OR r.provider_message_id=ANY($5::text[]))
        ORDER BY r.sent_at DESC NULLS LAST LIMIT 1`,[workspace,from,dest,refs,ids]);
      if(!rows[0]?.message_id_header)return {matched:false};
      const key=createHash('sha256').update(workspace+':'+mid).digest('hex');
      await this.infra.redis.del('sync-healthy:'+rows[0].sender_id);
      await this.infra.queues.replySync.add('inbound-reply',{workspaceId:workspace,senderId:rows[0].sender_id,
        inReplyTo:rows[0].message_id_header,providerMessageId:mid,fromEmail:from,subject:mail.subject??'',bodyText:mail.text??''},
        {jobId:'ses-'+key,attempts:5,backoff:{type:'exponential',delay:2000},removeOnComplete:10000});
      return {queued:true};
    }
    const db=await this.infra.pool.connect();
    try{
      await db.query('BEGIN');
      const {rows:[r]}=await db.query(`SELECT r.*,lower(l.email) AS address FROM campaign_recipients r
        JOIN campaigns c ON c.id=r.campaign_id JOIN sender_accounts s ON s.id=r.sender_id AND s.workspace_id=c.workspace_id
        JOIN leads l ON l.id=r.lead_id AND l.workspace_id=c.workspace_id
        WHERE c.workspace_id=$1 AND s.provider='ses' AND r.provider_message_id=$2 FOR UPDATE OF r`,[workspace,mid]);
      if(!r){await db.query('ROLLBACK');return {matched:false};}
      const once=await db.query('INSERT INTO ses_events(event_key) VALUES($1) ON CONFLICT DO NOTHING',[workspace+':'+mid+':'+type]);
      if(once.rowCount){
        if(type==='Delivery')await db.query("UPDATE campaign_recipients SET delivered_at=now(),status=CASE WHEN status='sent' THEN 'delivered' ELSE status END WHERE id=$1",[r.id]);
        if(type==='Bounce'){
          await db.query("UPDATE campaign_recipients SET status='bounced' WHERE id=$1",[r.id]);
          await db.query('UPDATE campaigns SET bounce_count=bounce_count+1 WHERE id=$1',[r.campaign_id]);
        }
        if(type==='Complaint'||(type==='Bounce'&&p.bounce?.bounceType==='Permanent')){
          const status=type==='Complaint'?'complained':'bounced';
          await db.query("UPDATE leads SET status=$1,updated_at=now() WHERE id=$2 AND workspace_id=$3 AND status='active'",[status,r.lead_id,workspace]);
          await db.query('INSERT INTO suppression_entries(workspace_id,pattern,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[workspace,r.address,status]);
        }
        await db.query("INSERT INTO tracking_events(workspace_id,campaign_id,recipient_id,event_type,classification) VALUES($1,$2,$3,$4,'human')",[workspace,r.campaign_id,r.id,type.toLowerCase()]);
      }
      await db.query('COMMIT');
      return {processed:type};
    }catch(err){await db.query('ROLLBACK');throw err;}finally{db.release();}
  }
}
@Module({controllers:[SesWebhooksController]})
export class WebhooksModule {}
