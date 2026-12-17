import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, hashIpAddress } from './crypto';
import { normalizeContactColumns, parseCsvRecords, parseLeadCsv, serializeCsvRecords } from './csv';
import { generateWarmupPreview, resolveWarmupDailyCap } from './warmup';

describe('@mailforge/shared crypto', () => {
  const testKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  it('encrypts and decrypts secrets round-trip with unique IVs', () => {
    const secret = JSON.stringify({ refreshToken: '1//0g-refresh-token', smtpPass: 's3cr3t!' });
    const enc1 = encryptSecret(secret, testKey);
    const enc2 = encryptSecret(secret, testKey);

    expect(enc1).not.toEqual(enc2);
    expect(enc1.split('.')).toHaveLength(3);
    expect(decryptSecret(enc1, testKey)).toBe(secret);
    expect(decryptSecret(enc2, testKey)).toBe(secret);
  });

  it('rejects tampered ciphertext', () => {
    const enc = encryptSecret('top-secret', testKey);
    const parts = enc.split('.');
    parts[2] = Buffer.from('tampered').toString('base64');
    expect(() => decryptSecret(parts.join('.'), testKey)).toThrow();
  });

  it('deterministically hashes IP addresses for privacy', () => {
    expect(hashIpAddress('203.0.113.10')).toBe(hashIpAddress('203.0.113.10'));
    expect(hashIpAddress('203.0.113.10')).not.toBe(hashIpAddress('203.0.113.11'));
  });
});

describe('@mailforge/shared RFC-4180 CSV parser', () => {
  it('maps scraper headings and reserves fixed contact columns', () => {
    const [row] = parseLeadCsv('Email Address,firstName,lastName,Business Name,Mobile Number,Job Title\na@example.test,Ada,Lovelace,Example,123,Engineer');
    expect(row).toEqual({
      email: 'a@example.test', first_name: 'Ada', last_name: 'Lovelace',
      company: 'Example', phone: '123', 'custom.job_title': 'Engineer',
    });
    expect(() => parseLeadCsv('Email,Work Email\na@example.test,a@example.test')).toThrow(/duplicate columns/);
    expect(normalizeContactColumns(['Contact', 'Email Address', 'Last Template', 'Job title', 'job_title'])).toEqual(['Job title']);
  });

  it('handles quoted commas, escaped quotes, and custom fields', () => {
    const csv =
      'Email,First Name,Company,Website\n"alex@acme.io","Alex","Acme, Inc. ""Labs""","https://acme.io"\n"priya@seo.co","Priya","RankBoost, LLC","https://seo.co"';
    const parsed = parseCsvRecords(csv);
    expect(parsed.headers).toEqual(['email', 'first_name', 'company', 'website']);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].company).toBe('Acme, Inc. "Labs"');
    expect(parsed.rows[1].company).toBe('RankBoost, LLC');

    const roundTrip = serializeCsvRecords(parsed.headers, parsed.rows);
    expect(parseCsvRecords(roundTrip).rows).toEqual(parsed.rows);
  });
});

describe('@mailforge/shared warmup calculator', () => {
  it('calculates linear warmup ramp clamped at maxDailyCap', () => {
    const plan = { startDailyCap: 5, dailyIncrement: 5, maxDailyCap: 30 };
    expect(resolveWarmupDailyCap(plan, 1)).toBe(5);
    expect(resolveWarmupDailyCap(plan, 2)).toBe(10);
    expect(resolveWarmupDailyCap(plan, 6)).toBe(30);
    expect(resolveWarmupDailyCap(plan, 15)).toBe(30);
  });

  it('honors explicit day-wise custom schedules', () => {
    const plan = {
      startDailyCap: 5,
      dailyIncrement: 5,
      maxDailyCap: 100,
      customSchedule: [
        { day: 1, maxSends: 5 },
        { day: 2, maxSends: 8 },
        { day: 5, maxSends: 25 },
      ],
    };
    expect(resolveWarmupDailyCap(plan, 1)).toBe(5);
    expect(resolveWarmupDailyCap(plan, 2)).toBe(8);
    expect(resolveWarmupDailyCap(plan, 3)).toBe(8);
    expect(resolveWarmupDailyCap(plan, 5)).toBe(25);
    expect(generateWarmupPreview(plan, 5)).toHaveLength(5);
  });
});
