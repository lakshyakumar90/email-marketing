export type BlockType = 'heading' | 'text' | 'image' | 'button' | 'divider';

export interface EmailBlock {
  id: string;
  type: BlockType;
  content: string;
  url?: string;
}

export interface SavedTemplate {
  id: string;
  name: string;
  subject: string;
  mode: 'visual' | 'html';
  accentColor: string;
  bgColor: string;
  blocks: EmailBlock[];
  rawHtml: string;
}

export const MERGE_TAGS = [
  '{{first_name | default: "there"}}',
  '{{business_name}}',
  '{{business_slug}}',
  '{{domain}}',
  '{{website}}',
];

export const SAMPLE_LEADS = [
  {
    label: 'Alex Rivera — Acme Web Studio',
    first_name: 'Alex',
    business_name: 'Acme Web Studio',
    business_slug: 'acme-web-studio',
    domain: 'acme-web.io',
    website: 'https://acme-web.io',
  },
  {
    label: 'Priya Nair — RankBoost SEO',
    first_name: 'Priya',
    business_name: 'RankBoost SEO',
    business_slug: 'rankboost-seo',
    domain: 'rankboost.co',
    website: 'https://rankboost.co',
  },
];

export function compileBlocksToHtml(
  blocks: EmailBlock[],
  accentColor: string,
  bgColor: string,
): string {
  const inner = blocks
    .map((b) => {
      if (b.type === 'heading') {
        return `<h2 style="margin:0 0 12px;color:${accentColor};font-size:22px;line-height:1.3;">${b.content}</h2>`;
      }
      if (b.type === 'text') {
        return `<p style="margin:0 0 14px;color:#1e293b;font-size:15px;line-height:1.65;">${b.content}</p>`;
      }
      if (b.type === 'image') {
        return `<div style="margin:16px 0;"><img src="${b.url || 'https://placehold.co/560x200/1e40af/ffffff?text=Campaign+Visual'}" alt="${b.content}" style="width:100%;border-radius:8px;display:block;" /></div>`;
      }
      if (b.type === 'button') {
        return `<div style="margin:20px 0;"><a href="${b.url || 'https://example.com/audit/{{business_slug}}'}" style="display:inline-block;background:${accentColor};color:#ffffff;padding:11px 22px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">${b.content}</a></div>`;
      }
      return `<hr style="border:none;border-top:1px solid #e2e8f0;margin:18px 0;" />`;
    })
    .join('\n  ');

  return `<div style="background:${bgColor};padding:24px;font-family:Inter,Arial,sans-serif;">\n  <div style="max-width:560px;margin:0 auto;background:#ffffff;padding:28px;border-radius:10px;border:1px solid #e2e8f0;">\n  ${inner}\n  </div>\n</div>`;
}
