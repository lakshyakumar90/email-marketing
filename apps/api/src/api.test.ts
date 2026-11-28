import { describe, expect, it } from 'vitest';
import { CreateCampaignSchema, CreateLeadSchema } from '@mailforge/shared';
import { parseWithZod } from './common/request.utils';
import { hashPassword, signJwt, verifyJwt, verifyPassword } from './modules/auth.module';
import { TemplatesService } from './modules/templates.module';

describe('@mailforge/api auth & security', () => {
  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('SuperStrongP@ss2026!');
    expect(verifyPassword('SuperStrongP@ss2026!', hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('signs, verifies, and rejects tampered or expired HS256 JWTs', () => {
    const secret = 'unit-test-jwt-secret';
    const token = signJwt(
      { sub: 'user-1', wid: 'ws-1', email: 'lakshya@mailforge.app', role: 'owner' },
      secret,
      3600,
    );
    const decoded = verifyJwt(token, secret);
    expect(decoded?.sub).toBe('user-1');
    expect(decoded?.wid).toBe('ws-1');

    // Tampered token
    expect(verifyJwt(`${token}x`, secret)).toBeNull();

    // Expired token
    const expired = signJwt(
      { sub: 'user-1', wid: 'ws-1', email: 'lakshya@mailforge.app', role: 'owner' },
      secret,
      -10,
    );
    expect(verifyJwt(expired, secret)).toBeNull();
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
    expect(camp.minDelaySeconds).toBe(30);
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
