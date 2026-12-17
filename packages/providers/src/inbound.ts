import type {InboundReplyMessage} from './types';

type Header = {name:string; value:string};
type Part = {mimeType?:string; headers?:Header[]; body?:{data?:string}; parts?:Part[]; filename?:string};
function plain(p:Part):string {
  if(p.filename) return '';
  if(p.mimeType==='text/plain' && p.body?.data) return Buffer.from(p.body.data,'base64url').toString();
  return (p.parts??[]).map(plain).filter(Boolean).join('\n');
}
function header(headers:Header[] = [], name:string){
  return headers.find(h=>h.name.toLowerCase()===name)?.value ?? '';
}
function links(headers:Header[] = []){
  return {inReplyTo:header(headers,'in-reply-to'),references:header(headers,'references').match(/<[^<>]+>/g)??[]};
}
async function get<T>(url:string,token:string):Promise<T>{
  const res=await fetch(url,{headers:{Authorization:'Bearer '+token,Prefer:'outlook.body-content-type="text"'},signal:AbortSignal.timeout(20000),redirect:'error'});
  if(!res.ok)throw Error('Mailbox read failed '+res.status);
  return res.json() as Promise<T>;
}
export async function gmailReplies(token:string,since:Date){
  const base='https://gmail.googleapis.com/gmail/v1/users/me/messages';
  const query=new URLSearchParams({q:'in:inbox after:'+Math.floor(since.getTime()/1000)});
  const out:InboundReplyMessage[]=[];
  for(;;){
    const page=await get<{messages?:{id:string}[];nextPageToken?:string}>(base+'?'+query,token);
    for(const {id} of page.messages??[]){
      const m=await get<{payload:Part;threadId:string;internalDate:string}>(base+'/'+encodeURIComponent(id),token);
      const h=m.payload.headers;
      const from=header(h,'from');
      out.push({providerMessageId:id,providerThreadId:m.threadId,fromEmail:from.match(/<([^>]+)>/)?.[1]??from,
        subject:header(h,'subject'),bodyText:plain(m.payload),receivedAt:new Date(Number(m.internalDate)),...links(h)});
    }
    if(!page.nextPageToken)return out;
    query.set('pageToken',page.nextPageToken);
  }
}
type GraphMail={id:string;conversationId:string;receivedDateTime:string;subject:string;internetMessageHeaders?:Header[];body?:{content:string};from?:{emailAddress:{address:string}}};
export async function graphReplies(token:string,since:Date){
  const out:InboundReplyMessage[]=[];
  const originals=new Map<string,string>();
  for(const folder of ['sentitems','inbox']){
    const query=new URLSearchParams({'$filter':(folder==='inbox'?'receivedDateTime':'sentDateTime')+' ge '+(folder==='inbox'?since:new Date(since.getTime()-30*86400000)).toISOString(),
      '$select':'id,conversationId,internetMessageHeaders'+(folder==='inbox'?',subject,body,from,receivedDateTime':''),'$top':'100'});
    let url='https://graph.microsoft.com/v1.0/me/mailFolders/'+folder+'/messages?'+query;
    while(url){
      if(new URL(url).origin!=='https://graph.microsoft.com')throw Error('Unexpected Graph host');
      const page=await get<{value:GraphMail[];'@odata.nextLink'?:string}>(url,token);
      for(const m of page.value){
        const h=m.internetMessageHeaders;
        if(folder==='sentitems'){
          const key=header(h,'message-id'), value=header(h,'x-mailforge-message-id');
          if(key&&value)originals.set(key,value);
          continue;
        }
        const {inReplyTo,references}=links(h);
        if(m.from)out.push({providerMessageId:m.id,providerThreadId:m.conversationId,fromEmail:m.from.emailAddress.address,
          subject:m.subject??'',bodyText:m.body?.content??'',receivedAt:new Date(m.receivedDateTime),
          inReplyTo:originals.get(inReplyTo)??inReplyTo,references:references.map(r=>originals.get(r)??r)});
      }
      url=page['@odata.nextLink']??'';
    }
  }
  return out;
}
