export interface LeadTemplateContext {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  website?: string | null;
  phone?: string | null;
  customFields?: Record<string, string | number | boolean | null>;
}

/**
 * Extracts a clean root domain from a website URL or email address
 * (e.g., "https://www.acme-agency.io/pricing" -> "acme-agency.io").
 */
export function extractDomain(website?: string | null, email?: string): string {
  if (website && website.trim()) {
    try {
      const normalized = /^https?:\/\//i.test(website.trim())
        ? website.trim()
        : `https://${website.trim()}`;
      const hostname = new URL(normalized).hostname.replace(/^www\./i, '');
      if (hostname) return hostname;
    } catch {
      // fall through to email domain
    }
  }
  if (email && email.includes('@')) {
    return email.split('@')[1].trim().toLowerCase();
  }
  return '';
}

/**
 * Generates a human-friendly URL/business slug from company name or domain
 * (e.g., "Acme Web Studio LLC" -> "acme-web-studio-llc").
 */
export function buildBusinessSlug(company?: string | null, domain?: string): string {
  const source = (company && company.trim()) || (domain ? domain.split('.')[0] : '');
  return source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders merge tags with optional default fallbacks:
 *   {{first_name | default: "there"}}
 *   {{company_name}} / {{business_name}} / {{business_slug}} / {{domain}} / {{website}}
 *   {{custom.industry | default: "your team"}}
 */
export function renderPersonalization(
  template: string,
  lead: LeadTemplateContext,
  options: { escapeValues?: boolean } = {},
): string {
  const domain = extractDomain(lead.website, lead.email);
  const businessSlug = buildBusinessSlug(lead.company, domain);
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim();

  const dictionary: Record<string, string> = {
    email: lead.email,
    first_name: lead.firstName?.trim() ?? '',
    last_name: lead.lastName?.trim() ?? '',
    full_name: fullName,
    name: lead.firstName?.trim() || fullName,
    company: lead.company?.trim() ?? '',
    company_name: lead.company?.trim() ?? '',
    business_name: lead.company?.trim() || domain,
    business_slug: businessSlug,
    website: lead.website?.trim() ?? (domain ? `https://${domain}` : ''),
    domain,
    phone: lead.phone?.trim() ?? '',
  };

  if (lead.customFields) {
    for (const [key, val] of Object.entries(lead.customFields)) {
      const normalizedKey = key.trim().toLowerCase();
      const strVal = val === null || val === undefined ? '' : String(val);
      dictionary[normalizedKey] = strVal;
      dictionary[`custom.${normalizedKey}`] = strVal;
    }
  }

  // Matches {{ variable }} or {{ variable | default: "fallback" }}
  const tokenRegex = /\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*default:\s*(?:"([^"]*)"|'([^']*)'))?\s*\}\}/g;

  return template.replace(tokenRegex, (_match, rawKey: string, doubleFallback?: string, singleFallback?: string) => {
    const key = rawKey.toLowerCase();
    const resolved = dictionary[key];
    const fallback = doubleFallback ?? singleFallback ?? '';
    const finalValue = resolved && resolved.length > 0 ? resolved : fallback;
    return options.escapeValues ? escapeHtml(finalValue) : finalValue;
  });
}
