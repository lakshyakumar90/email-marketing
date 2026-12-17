import {Controller,Get,Query,ForbiddenException} from '@nestjs/common';
import {z} from 'zod';
import {InfraService} from '../common/infra.module';
import {WorkspaceMemberParam,parseWithZod,type WorkspaceMember} from '../common/request.utils';

export function warnings(sent:number,bounces:number,complaints:number){
  const flags:string[]=[];
  if(complaints)flags.push(complaints/Math.max(1,sent)>=0.001?'Review complaint rate':'Complaint reported');
  if(sent>=50 && bounces/sent>=0.02)flags.push('Bounce rate ≥ 2%');
  return flags;
}

@Controller('analytics/performance')
export class ReportController{
  constructor(private infra:InfraService){}
  @Get('health')
  async health(@WorkspaceMemberParam() member:WorkspaceMember){
    if(!['admin','owner'].includes(member.role))throw new ForbiddenException();
    const {rows}=await this.infra.pool.query(`SELECT s.id,s.from_email AS email,s.provider FROM sender_accounts s
      WHERE s.workspace_id=$1 AND s.is_active AND ($2::uuid IS NULL OR EXISTS(
        SELECT 1 FROM executive_resource_grants g WHERE g.workspace_id=s.workspace_id AND g.resource_id=s.id
          AND g.member_id=$2 AND g.kind='sender')) ORDER BY s.from_email`,[member.workspaceId,member.selectedExecutiveId??null]);
    const results=[];
    for(let i=0;i<rows.length;i+=250){
      const page=rows.slice(i,i+250);
      const values=await this.infra.redis.mget(...page.flatMap(r=>['sender-verification:'+r.id,'sync-healthy:'+r.id]));
      for(const [j,r] of page.entries()){
        const check=JSON.parse(values[j*2]||'null');
        const dns=check?.dns;
        const flags=[];
        if(!check || Date.now()-Date.parse(check.checkedAt)>36*3600000)flags.push('Verification overdue');
        if(check && !check.connection?.ok)flags.push('Connection failed');
        if(dns && !dns.hasSpf)flags.push('Check SPF');
        if(dns && !dns.hasDmarc)flags.push('Check DMARC');
        if(dns && !dns.dkimSelectors?.length)flags.push('DKIM unconfirmed');
        if(!values[j*2+1])flags.push('Reply sync stale');
        results.push({sender:r.email,provider:r.provider,verified:check?.checkedAt??'Pending',
          DKIM:dns?.dkimSelectors?.join(', ')||'Unconfirmed',lastSync:values[j*2+1]??'Unavailable',alerts:flags.join(', ')});
      }
    }
    return results;
  }
  @Get()
  async report(@WorkspaceMemberParam() member:WorkspaceMember,@Query() input:unknown){
    if(!['admin','owner'].includes(member.role))throw new ForbiddenException();
    const {days,group}=parseWithZod(z.object({days:z.coerce.number().int().min(1).max(90).default(7),
      group:z.enum(['sender','employee','campaign','provider','date']).default('sender')}),input);
    const dim={
      sender:"s.from_email",employee:"coalesce(u.email,'Workspace')",campaign:"c.name||' ('||c.id::text||')'",
      provider:"s.provider",date:"to_char(r.sent_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD')"
    }[group];
    const {rows}=await this.infra.pool.query(`
      WITH cohort AS MATERIALIZED (
        SELECT r.id,r.status,r.delivered_at,r.sender_id,coalesce(${dim},'Unavailable') AS label
        FROM campaigns c JOIN campaign_recipients r ON r.campaign_id=c.id
        LEFT JOIN users u ON u.id=c.owner_id AND u.workspace_id=c.workspace_id
        LEFT JOIN sender_accounts s ON s.id=r.sender_id AND s.workspace_id=c.workspace_id
        WHERE c.workspace_id=$1 AND ($2::uuid IS NULL OR c.owner_id=$2)
          AND r.sent_at>=now()-$3::int*interval '1 day'
      ), events AS (
        SELECT t.recipient_id,
          bool_or(event_type='open' AND classification='human') AS opened,
          bool_or(event_type='click' AND classification='human') AS clicked,
          count(*) FILTER(WHERE event_type='open' AND classification<>'human') AS filtered,
          bool_or(event_type='complaint') AS complaint,
          bool_or(event_type='unsubscribe') AS unsub
        FROM tracking_events t JOIN cohort a ON a.id=t.recipient_id
        WHERE t.workspace_id=$1 AND t.created_at>=now()-($3::int+1)*interval '1 day' GROUP BY t.recipient_id
      ), responses AS (
        SELECT DISTINCT p.recipient_id FROM replies p JOIN cohort a ON a.id=p.recipient_id WHERE p.workspace_id=$1
      )
      SELECT label,count(*)::int AS sent,count(delivered_at)::int AS delivered,
        count(*) FILTER(WHERE opened)::int AS opens,coalesce(sum(filtered),0)::int AS filtered,
        count(*) FILTER(WHERE clicked)::int AS clicks,count(p.recipient_id)::int AS replies,
        count(*) FILTER(WHERE opened AND p.recipient_id IS NULL)::int AS unanswered,
        count(*) FILTER(WHERE status='bounced')::int AS bounces,
        count(*) FILTER(WHERE complaint)::int AS complaints,
        count(*) FILTER(WHERE unsub OR status='unsubscribed')::int AS unsubscribes
      FROM cohort a LEFT JOIN events e ON e.recipient_id=a.id LEFT JOIN responses p ON p.recipient_id=a.id
      GROUP BY label ORDER BY sent DESC,label`,[member.workspaceId,member.selectedExecutiveId??null,days]);
    return rows.map(r=>({...r,replyPercent:(100*r.replies/r.sent).toFixed(2),bouncePercent:(100*r.bounces/r.sent).toFixed(2),
      complaintPercent:(100*r.complaints/r.sent).toFixed(3),alerts:warnings(r.sent,r.bounces,r.complaints).join(', ')}));
  }
}
