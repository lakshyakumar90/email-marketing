import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CreateCampaignSchema, CreateLeadSchema } from '@mailforge/shared';
import { WorkspaceGuard } from './common/workspace.guard';
import type { AuthService } from './modules/auth.module';
import { parseWithZod } from './common/request.utils';
import { hashPassword, verifyPassword } from './modules/auth.module';
import { TemplatesService } from './modules/templates.module';

describe('@mailforge/api auth & security', () => {
  it('requires an authenticated workspace regardless of the request workspace header', async () => {
    const resolveMember = vi.fn().mockResolvedValue({ id: 'admin-id', role: 'admin', workspaceId: 'actual-workspace' });
    const guard = new WorkspaceGuard({ resolveMember } as unknown as AuthService);
    const request = {
      method: 'GET',
      path: '/api/v1/leads/export/csv',
      headers: { 'x-workspace-id': 'other-workspace', cookie: '' },
      get: () => undefined,
      workspaceUser: undefined,
    };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow('Sign in required');
    expect(resolveMember).not.toHaveBeenCalled();

    request.headers.cookie = 'mailforge_session=valid-session';
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolveMember).toHaveBeenCalledWith('mailforge_session=valid-session');
    expect(request.workspaceUser).toEqual({ id: 'admin-id', role: 'admin', workspaceId: 'actual-workspace' });
  });

  it('limits executive reporting to aggregate counts and denies unknown roles', async () => {
    const resolveMember = vi.fn().mockResolvedValue({ id: 'a', workspaceId: 'w', role: 'executive' });
    const guard = new WorkspaceGuard({ resolveMember } as unknown as AuthService);
    const request = { method: 'GET', path: '/api/v1/unibox/lead-counts', headers: { cookie: 'session' }, get: () => undefined };
    const context = { switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ setHeader: vi.fn() }) }) } as unknown as ExecutionContext;
    await expect(guard.canActivate(context)).resolves.toBe(true);
    for (const route of ['unibox/qualified-leads','unibox/qualified-leads/export.csv','auth/members','senders']) {
      request.path = '/api/v1/' + route;
      await expect(guard.canActivate(context)).rejects.toThrow();
    }
    Object.assign(request, {query:{viewUser:'someone-else'}});
    request.path='/api/v1/campaigns';
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request).toMatchObject({workspaceUser:{id:'a',role:'executive',selectedExecutiveId:undefined}});
    resolveMember.mockResolvedValue({role:'client'});
    await expect(guard.canActivate(context)).rejects.toThrow();
    resolveMember.mockResolvedValue({ role: 'unknown' });
    await expect(guard.canActivate(context)).rejects.toThrow();
  });

  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('SuperStrongP@ss2026!');
    expect(verifyPassword('SuperStrongP@ss2026!', hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
  });


});

describe('@mailforge/api Zod validation & template preview', () => {
  it('applies schema defaults and rejects malformed emails', () => {
    const lead = parseWithZod(CreateLeadSchema, { email: '  Founder@Acme.IO  ', company: 'Acme' });
    expect(lead.email).toBe('founder@acme.io');
    expect(lead.customFields).toEqual({});

    expect(() => parseWithZod(CreateLeadSchema, { email: 'not-an-email' })).toThrow();

    const camp = parseWithZod(CreateCampaignSchema, {
      name: 'SEO Outreach',
      templateId: '00000000-0000-0000-0000-000000000010',
      senderIds: ['00000000-0000-0000-0000-000000000020'],
    });
    expect(camp.enableHoneypot).toBe(true);
    expect(camp.minDelaySeconds).toBe(5);
  });

  it('renders live merge-tag previews safely with HTML escaping', () => {
    const service = new TemplatesService(null as never);
    const preview = service.preview(
      'Audit for {{business_name}}',
      '<p>Hi {{first_name | default: "there"}}, visit /{{business_slug}} ({{domain}})</p>',
      {
        email: 'ceo@bright-labs.io',
        firstName: '<script>alert(1)</script>',
        company: 'Bright Labs',
        website: 'https://www.bright-labs.io',
      },
    );
    expect(preview.renderedSubject).toBe('Audit for Bright Labs');
    expect(preview.renderedHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(preview.renderedHtml).toContain('/bright-labs (bright-labs.io)');
  });
});
