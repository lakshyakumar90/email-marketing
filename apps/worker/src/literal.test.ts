import {it,expect} from 'vitest';
import {literalBody} from './literal';
import {CreateCampaignSchema,parseLeadCsv} from '@mailforge/shared';
const id='00000000-0000-4000-8000-000000000001';
const draft={name:'Dummy',senderIds:[id],targetAllLeads:true};
const msg={email:'Ali@example.com',subject:'Test',body:'Hello'};
it('keeps literal tags and escapes markup',()=>expect(literalBody('{{name}}\n<script>&')).toBe('{{name}}<br>&lt;script&gt;&amp;'));
it('makes pasted web addresses trackable links and escapes query values',()=>expect(literalBody('Visit https://example.com/page?a=1&b=2.')).toBe('Visit <a href="https://example.com/page?a=1&amp;b=2" rel="noopener noreferrer">https://example.com/page?a=1&amp;b=2</a>.'));
it('handles multiline messages',()=>expect(parseLeadCsv('Email,Subject,Message\na@example.com,Test,"Hi,\nAli"')[0]?.['custom.message']).toBe('Hi,\nAli'));
it('keeps standard mode',()=>expect(CreateCampaignSchema.parse({...draft,templateId:id}).templateId).toBe(id));
it('normalizes custom addresses',()=>expect(CreateCampaignSchema.parse({...draft,messages:[msg]}).messages?.[0]?.email).toBe('ali@example.com'));
it('accepts manual custom recipients with a fixed audience',()=>expect(CreateCampaignSchema.parse({...draft,audienceMode:'manual',messages:[msg]}).audienceMode).toBe('manual'));
it('rejects manual audience without recipient messages',()=>expect(CreateCampaignSchema.safeParse({...draft,audienceMode:'manual',templateId:id}).success).toBe(false));
for(const [i,invalid] of [{},{messages:[]},{messages:[msg],templateId:id},{messages:[msg],audienceMode:'live'},{messages:[msg,{...msg,email:'ali@example.com'}]},{messages:[{...msg,body:' '}]},{messages:[{...msg,subject:'a\nb'}]}].entries())
  it('rejects invalid campaign '+i,()=>expect(CreateCampaignSchema.safeParse({...draft,...invalid}).success).toBe(false));

it('accepts a custom follow-up with a human-open condition',()=>{
  const messages=[{...msg,follow:'Hello again',days:4,opened:true}];
  expect(CreateCampaignSchema.parse({...draft,messages}).messages?.[0]).toMatchObject({days:4,opened:true,follow:'Hello again'});
});
it('rejects empty follow-ups and unsafe delays',()=>{
  for(const patch of [{follow:' '},{days:0},{days:31}])
    expect(CreateCampaignSchema.safeParse({...draft,messages:[{...msg,...patch}]}).success).toBe(false);
});
