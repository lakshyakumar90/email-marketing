import {Controller,Post,Param,Body,ForbiddenException,NotFoundException,ConflictException} from '@nestjs/common';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {InfraService} from '../common/infra.module';
import {WorkspaceMemberParam,parseWithZod,type WorkspaceMember} from '../common/request.utils';

const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const content=z.string().trim().min(1).max(8192).regex(/^[^\x00]+$/);
const action=z.discriminatedUnion('op',[
  z.object({op:z.literal('stop')}),
  z.object({op:z.literal('list'),after:z.string().max(320).default(''),search:z.string().max(320).default('')}),
  z.object({op:z.literal('edit'),email:z.string().email(),revision:z.string(),messages:z.array(content).min(1).max(5)})
]);

@Controller()
export class ControlsController{
 constructor(private infra:InfraService){}
 @Post('admin/cleanup')
 async cleanup(@WorkspaceMemberParam() user:WorkspaceMember,@Body() body:unknown){
   if(!['admin','owner'].includes(user.role)||user.selectedExecutiveId)throw new ForbiddenException();
   const filter=parseWithZod(z.object({
     kind:z.enum(['contacts','lists','templates','campaigns','imports']),
     before:z.string().datetime().refine(d=>Date.parse(d)<Date.now()),
     search:z.string().trim().max(180).default(''),
     confirmation:z.string().length(64).optional()
   }).strict(),body);
   const [table,label,date,condition]={
     contacts:['leads','email','created_at',`a.status IN ('active','inactive')
       AND NOT EXISTS(SELECT FROM campaign_recipients r WHERE r.lead_id=a.id)
       AND NOT EXISTS(SELECT FROM replies p WHERE p.lead_id=a.id)
       AND NOT EXISTS(SELECT FROM qualified_leads q WHERE q.lead_id=a.id)
       AND NOT EXISTS(SELECT FROM campaign_messages m JOIN campaigns c ON c.id=m.campaign_id WHERE c.workspace_id=a.workspace_id AND m.email=lower(a.email))`],
     lists:['lists','name','created_at',`NOT EXISTS(SELECT FROM list_leads l WHERE l.list_id=a.id)
       AND NOT EXISTS(SELECT FROM campaigns c WHERE c.workspace_id=a.workspace_id AND c.list_ids ? a.id::text)`],
     templates:['templates','name','updated_at',`NOT EXISTS(SELECT FROM campaigns c WHERE c.template_id=a.id)
       AND NOT EXISTS(SELECT FROM replies p WHERE p.template_id=a.id)
       AND NOT EXISTS(SELECT FROM executive_resource_grants g WHERE g.kind='template' AND g.resource_id=a.id)`],
     campaigns:['campaigns','name','created_at',`a.status IN ('draft','cancelled') AND a.follow_parent IS NULL
       AND NOT EXISTS(SELECT FROM campaigns c WHERE c.follow_parent=a.id)
       AND NOT EXISTS(SELECT FROM campaign_recipients r WHERE r.campaign_id=a.id)`],
     imports:['csv_imports','checksum','expires_at','a.expires_at<now()']
   }[filter.kind] as [string,string,string,string];
   const db=await this.infra.pool.connect();
   try{
     await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
     const {rows}=await db.query(`SELECT a.id,a.xmin::text AS version,a.${label} AS label FROM ${table} a
       WHERE a.workspace_id=$1 AND a.${date}<$2 AND strpos(lower(a.${label}),lower($3))>0 AND ${condition}
       ORDER BY a.id LIMIT 1001 FOR UPDATE OF a`,[user.workspaceId,filter.before,filter.search]);
     const batch=rows.slice(0,1000);
     const confirmation=digest([user.workspaceId,user.id,filter.kind,filter.before,filter.search,batch]);
     if(filter.confirmation){
       if(!batch.length || confirmation!==filter.confirmation)throw new ConflictException('Selection changed. Preview again.');
       const result=await db.query(`DELETE FROM ${table} WHERE workspace_id=$1 AND id=ANY($2::uuid[])`,[user.workspaceId,batch.map(r=>r.id)]);
       if(result.rowCount!==batch.length)throw new ConflictException();
       await db.query('INSERT INTO cleanup_history(workspace_id,actor_id,kind,cutoff,removed) VALUES ($1,$2,$3,$4,$5)',
         [user.workspaceId,user.id,filter.kind,filter.before,result.rowCount]);
     }
     await db.query('COMMIT');
     return {count:batch.length,more:rows.length>1000,sample:batch.slice(0,10).map(r=>r.label),confirmation};
   }catch(err){await db.query('ROLLBACK');throw err;}finally{db.release();}
 }

 @Post('campaigns/:id/sequence')
 async sequence(@WorkspaceMemberParam() user:WorkspaceMember,@Param('id') id:string,@Body() body:unknown){
   const input=parseWithZod(action,body);
   const owner=user.role==='executive'?user.id:user.selectedExecutiveId??null;
   let key=parseWithZod(z.string().uuid(),id);
   const db=await this.infra.pool.connect();
   try{
     await db.query('BEGIN');
     const scope=[user.workspaceId,owner];
     const criteria='workspace_id=$1 AND ($2::uuid IS NULL OR owner_id=$2)';
     const chain=[];
     // Resolve a child to its original campaign, then lock in parent-first order.
     for(let n=0;n<6;n++){
       const parent=(await db.query('SELECT follow_parent FROM campaigns WHERE '+criteria+' AND id=$3',[...scope,key])).rows[0];
       if(!parent)throw new NotFoundException();
       if(!parent.follow_parent)break;
       key=parent.follow_parent;
     }
     for(let n=0;n<6;n++){
       const row=(await db.query('SELECT id,status,follow_parent,follow_stopped FROM campaigns WHERE '+criteria+
         (n?' AND follow_parent=$3':' AND id=$3')+' FOR UPDATE',[...scope,key])).rows[0];
       if(!row)break;
       chain.push(row);key=row.id;
     }
     if(!chain.length||chain[0].follow_parent)throw new NotFoundException();
     if(input.op==='stop'){
       await db.query(`UPDATE campaigns SET follow_stopped=true,status=CASE WHEN follow_parent IS NOT NULL
         AND status IN ('draft','scheduled','paused','running') THEN 'cancelled' ELSE status END
         WHERE id=ANY($1::uuid[])`,[chain.map(c=>c.id)]);
       await db.query("UPDATE campaign_recipients SET status='skipped',error_message='Follow-ups stopped' WHERE campaign_id=ANY($1::uuid[]) AND status='queued' AND message_id_header IS NULL",[chain.slice(1).map(c=>c.id)]);
       await db.query('COMMIT');return {stopped:true};
     }
     const leaf=chain[chain.length-1];
     const stopped=leaf.follow_stopped||leaf.status==='cancelled';
     if(stopped && input.op==='edit')throw new ConflictException('Sequence stopped');
     const rows=(await db.query(`SELECT m.email,m.body,m.follow_body,m.remaining,r.status,r.message_id_header
       FROM campaign_messages m LEFT JOIN leads l ON l.workspace_id=$1 AND lower(l.email)=m.email
       LEFT JOIN campaign_recipients r ON r.lead_id=l.id AND r.campaign_id=m.campaign_id
       WHERE m.campaign_id=$2 AND ($3::uuid IS NULL OR l.owner_id=$3)
       AND (m.follow_body IS NOT NULL OR $4) AND ${input.op==='edit'?'m.email=$5':'m.email>$5 AND strpos(m.email,lower($6))>0'}
       ORDER BY m.email LIMIT 51 FOR UPDATE OF m`,input.op==='edit'?[user.workspaceId,key,owner,!!leaf.follow_parent,input.email]:
         [user.workspaceId,key,owner,!!leaf.follow_parent,input.after,input.search])).rows;
     const entries=rows.slice(0,50).map(r=>{
       const current=!!leaf.follow_parent && r.status==='queued' && !r.message_id_header;
       const future=!['skipped','replied','failed','bounced','unsubscribed'].includes(r.status) && (!leaf.follow_parent || !!r.status);
       const messages=stopped?[]:[...(current?[r.body]:[]),...(future&&r.follow_body?[r.follow_body,...r.remaining.map((s:{body:string})=>s.body)]:[])];
       return {email:r.email,messages,first:chain.length-Number(current),current,revision:digest([key,r.email,current,messages])};
     });
     if(input.op==='edit'){
       const row=entries[0];
       if(!row||row.revision!==input.revision||row.messages.length!==input.messages.length)throw new ConflictException('Refresh the sequence before editing');
       if(row.current){
         const locked=await db.query(`SELECT r.id FROM campaign_recipients r JOIN leads l ON l.id=r.lead_id
           WHERE r.campaign_id=$1 AND lower(l.email)=$2 AND r.status='queued' AND r.message_id_header IS NULL FOR UPDATE OF r`,[key,row.email]);
         if(!locked.rows.length)throw new ConflictException('Submission already started');
       }
       const future=input.messages.slice(Number(row.current));
       const rest=rows[0].remaining.map((s:object,i:number)=>({...s,body:future[i+1]}));
       await db.query('UPDATE campaign_messages SET body=$3,follow_body=$4,remaining=$5 WHERE campaign_id=$1 AND email=$2',
         [key,row.email,row.current?input.messages[0]:rows[0].body,future[0]??null,JSON.stringify(rest)]);
     }
     await db.query('COMMIT');
     return {stopped,entries,more:rows.length>50};
   }catch(err){await db.query('ROLLBACK');throw err;}finally{db.release();}
 }
}
