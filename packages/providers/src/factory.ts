import { resolveTxt } from 'node:dns/promises';
import type { ProviderType } from '@mailforge/shared';
import { AwsSesAdapter } from './adapters/aws-ses.adapter';
import { GmailApiAdapter } from './adapters/gmail.adapter';
import { OutlookGraphAdapter } from './adapters/outlook.adapter';
import { SmtpAdapter } from './adapters/smtp.adapter';
import type {
  AwsSesCredentials,
  EmailProviderAdapter,
  GmailOAuthCredentials,
  OutlookGraphCredentials,
  SmtpCredentials,
} from './types';

export function createEmailProvider(
  provider: ProviderType,
  rawCredentials: Record<string, unknown>,
): EmailProviderAdapter {
  switch (provider) {
    case 'smtp':
      return new SmtpAdapter(rawCredentials as unknown as SmtpCredentials);
    case 'ses':
      return new AwsSesAdapter(rawCredentials as unknown as AwsSesCredentials);
    case 'gmail':
      return new GmailApiAdapter(rawCredentials as unknown as GmailOAuthCredentials);
    case 'outlook':
      return new OutlookGraphAdapter(rawCredentials as unknown as OutlookGraphCredentials);
    default: {
      const exhaustive: never = provider;
      throw new Error(`Unsupported email provider: ${String(exhaustive)}`);
    }
  }
}

export interface DnsDeliverabilityCheck {
  domain: string;
  dkimSelectors: string[];
  hasSpf: boolean;
  hasDmarc: boolean;
  spfRecord: string | null;
  dmarcRecord: string | null;
}

/**
 * Checks SPF and DMARC DNS TXT records before launching warmup or production campaigns.
 */
export async function checkDomainDeliverabilityDns(domain: string): Promise<DnsDeliverabilityCheck> {
  let spfRecord: string | null = null;
  let dmarcRecord: string | null = null;

  try {
    const rootTxt = await resolveTxt(domain);
    const flat = rootTxt.map((chunks) => chunks.join(''));
    spfRecord = flat.find((r) => r.toLowerCase().startsWith('v=spf1')) ?? null;
  } catch {
    spfRecord = null;
  }

  try {
    const dmarcTxt = await resolveTxt(`_dmarc.${domain}`);
    const flat = dmarcTxt.map((chunks) => chunks.join(''));
    dmarcRecord = flat.find((r) => r.toLowerCase().startsWith('v=dmarc1')) ?? null;
  } catch {
    dmarcRecord = null;
  }

  const selectors=(process.env.DKIM_SELECTORS??'default,google,selector1,selector2').split(',')
    .map(s=>s.trim()).filter(s=>/^[a-z0-9_-]{1,63}$/i.test(s)).slice(0,8);
  const found=await Promise.all(selectors.map(async selector=>{
    try{
      const records=await resolveTxt(selector+'._domainkey.'+domain);
      return records.some(chunks=>/(?:^|;)\s*p\s*=\s*[a-z0-9+/]+/i.test(chunks.join('')))?selector:null;
    }catch{return null;}
  }));
  return {
    dkimSelectors:found.filter((s):s is string=>s!==null),
    domain,
    hasSpf: Boolean(spfRecord),
    hasDmarc: Boolean(dmarcRecord),
    spfRecord,
    dmarcRecord,
  };
}
