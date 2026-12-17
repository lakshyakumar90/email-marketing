import {it,expect,vi,afterEach} from 'vitest';
import {graphReplies,gmailReplies} from './inbound';
afterEach(()=>{vi.unstubAllGlobals()});
function fixture(...pages:unknown[]){
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(pages.shift()))));
}
it('matches Graph transport IDs to the original outbound header',async()=>{
  fixture({value:[{internetMessageHeaders:[{name:'Message-ID',value:'<abc>'},{name:'X-MailForge-Message-ID',value:'<mf-test>'}]}]},
    {value:[{id:'123',from:{emailAddress:{address:'a@example.com'}},internetMessageHeaders:[{name:'In-Reply-To',value:'<abc>'}]}]});
  expect((await graphReplies('dummy',new Date()))[0]?.inReplyTo).toBe('<mf-test>');
});
it('decodes a Gmail response and follows pages',async()=>{
  fixture({messages:[],nextPageToken:'more'},{messages:[{id:'test'}]},{payload:{headers:[{name:'From',value:'A <a@example.com>'}],parts:[{mimeType:'text/plain',body:{data:'SGk'}}]}});
  expect((await gmailReplies('dummy',new Date()))[0]).toMatchObject({fromEmail:'a@example.com',bodyText:'Hi'});
});
