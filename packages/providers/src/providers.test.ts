import { describe, expect, it } from 'vitest';
import { createEmailProvider } from './factory';

describe('@mailforge/providers factory', () => {
  it('instantiates all four supported sending adapters', () => {
    const smtp = createEmailProvider('smtp', {
      host: 'localhost',
      port: 1025,
      secure: false,
      user: '',
      pass: '',
    });
    const ses = createEmailProvider('ses', {
      region: 'us-east-1',
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'SECRET',
    });
    const gmail = createEmailProvider('gmail', {
      accessToken: 'ya29.test',
      refreshToken: '1//test',
      clientId: 'cid',
      clientSecret: 'csec',
    });
    const outlook = createEmailProvider('outlook', {
      accessToken: 'eyJ.test',
      refreshToken: '0.test',
      tenantId: 'common',
    });

    expect(smtp.provider).toBe('smtp');
    expect(ses.provider).toBe('ses');
    expect(gmail.provider).toBe('gmail');
    expect(outlook.provider).toBe('outlook');
  });
});
