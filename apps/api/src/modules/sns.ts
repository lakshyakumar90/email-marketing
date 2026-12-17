import { ForbiddenException } from '@nestjs/common';
import { verify } from 'node:crypto';
import { z } from 'zod';

const envelope=z.object({
  TopicArn:z.string().regex(/^arn:aws:sns:[a-z0-9-]+:\d{12}:[a-zA-Z0-9_-]+$/),
  Type:z.enum(['Notification','SubscriptionConfirmation']), Message:z.string(),
  MessageId:z.string().uuid(),Timestamp:z.string().datetime(),SignatureVersion:z.literal('2'),
  Signature:z.string(), SigningCertURL:z.string(), Subject:z.string().optional(),
  SubscribeURL:z.string().optional(), Token:z.string().optional()
});
const certs=new Map<string,{pem:string,until:number}>();
export async function authenticateSNS(input:unknown){
  const parsed=envelope.safeParse(input);
  if(!parsed.success) throw new ForbiddenException();
  const e=parsed.data;
  const topics:Record<string,string>=JSON.parse(process.env.SES_TOPIC_WORKSPACES||'{}');
  const workspace=z.string().uuid().safeParse(topics[e.TopicArn]);
  const host='sns.'+e.TopicArn.split(':')[3]+'.amazonaws.com';
  const prefix='https://'+host+'/';
  if(!workspace.success || !e.SigningCertURL.startsWith(prefix) ||
    !/^SimpleNotificationService-[A-Za-z0-9_-]+\.pem$/.test(e.SigningCertURL.slice(prefix.length)) ||
    Math.abs(Date.now()-Date.parse(e.Timestamp))>86400000) throw new ForbiddenException();
  let cert=certs.get(e.SigningCertURL);
  if(!cert || cert.until<Date.now()){
    const r=await fetch(e.SigningCertURL,{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!r.ok)throw new ForbiddenException();
    cert={pem:await r.text(),until:Date.now()+3600000};
    if(certs.size>=16)certs.clear();
    certs.set(e.SigningCertURL,cert);
  }
  const fields:(keyof typeof e)[]=e.Type==='Notification'?
    ['Message','MessageId','Subject','Timestamp','TopicArn','Type']:
    ['Message','MessageId','SubscribeURL','Timestamp','Token','TopicArn','Type'];
  const bytes=fields.filter(k=>e[k]!==undefined).map(k=>k+'\n'+e[k]+'\n').join('');
  if(!verify('RSA-SHA256',Buffer.from(bytes),cert.pem,Buffer.from(e.Signature,'base64'))) throw new ForbiddenException();
  if(e.Type==='SubscriptionConfirmation'){
    if(!e.Token)throw new ForbiddenException();
    const params=new URLSearchParams({Action:'ConfirmSubscription',TopicArn:e.TopicArn,Token:e.Token});
    const result=await fetch(prefix+'?'+params,{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!result.ok)throw new Error('Subscription confirmation failed');
    return null;
  }
  return {workspace:workspace.data,payload:JSON.parse(e.Message)};
}
