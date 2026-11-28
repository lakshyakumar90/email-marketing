import { z } from 'zod';

export const QUEUE_NAMES = {
  CAMPAIGN_DISPATCH: 'campaign-dispatch',
  EMAIL_SEND: 'email-send',
  WARMUP_TICK: 'warmup-tick',
  CSV_IMPORT: 'csv-import',
  REPLY_SYNC: 'reply-sync',
  TRACKING_INGEST: 'tracking-ingest',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const ProviderTypeSchema = z.enum(['gmail', 'outlook', 'smtp', 'ses']);
export type ProviderType = z.infer<typeof ProviderTypeSchema>;

export const LeadStatusSchema = z.enum(['active', 'unsubscribed', 'bounced', 'complained']);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

export const CampaignStatusSchema = z.enum([
  'draft',
  'scheduled',
  'running',
  'paused',
  'completed',
  'cancelled',
]);
export type CampaignStatus = z.infer<typeof CampaignStatusSchema>;

export const EventClassificationSchema = z.enum(['human', 'mpp_proxy', 'security_scanner']);
export type EventClassification = z.infer<typeof EventClassificationSchema>;

export const TrackingEventTypeSchema = z.enum([
  'open',
  'click',
  'honeypot_click',
  'delivery',
  'bounce',
  'complaint',
  'unsubscribe',
]);
export type TrackingEventType = z.infer<typeof TrackingEventTypeSchema>;

export const ReplyCategorySchema = z.enum([
  'interested',
  'not_interested',
  'out_of_office',
  'unsubscribe',
  'uncategorized',
]);
export type ReplyCategory = z.infer<typeof ReplyCategorySchema>;

export const CreateLeadSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  firstName: z.string().max(120).optional().nullable(),
  lastName: z.string().max(120).optional().nullable(),
  company: z.string().max(200).optional().nullable(),
  website: z.string().max(300).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  customFields: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).default({}),
  listIds: z.array(z.string().uuid()).optional(),
});
export type CreateLeadDto = z.infer<typeof CreateLeadSchema>;

export const UpdateLeadSchema = CreateLeadSchema.partial();
export type UpdateLeadDto = z.infer<typeof UpdateLeadSchema>;

export const CreateListSchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(500).optional().nullable(),
});
export type CreateListDto = z.infer<typeof CreateListSchema>;

export const WarmupDayRuleSchema = z.object({
  day: z.number().int().min(1).max(365),
  maxSends: z.number().int().min(1).max(100000),
});
export type WarmupDayRule = z.infer<typeof WarmupDayRuleSchema>;

export const CreateWarmupPlanSchema = z.object({
  name: z.string().min(1).max(160),
  isShared: z.boolean().default(false),
  startDailyCap: z.number().int().min(1).max(5000).default(5),
  dailyIncrement: z.number().int().min(0).max(5000).default(5),
  maxDailyCap: z.number().int().min(1).max(100000).default(50),
  customSchedule: z.array(WarmupDayRuleSchema).optional(),
});
export type CreateWarmupPlanDto = z.infer<typeof CreateWarmupPlanSchema>;

export const CreateTemplateSchema = z.object({
  name: z.string().min(1).max(160),
  subject: z.string().min(1).max(300),
  editorMode: z.enum(['visual', 'html']).default('visual'),
  htmlContent: z.string().min(1),
  textContent: z.string().optional().nullable(),
  designJson: z.record(z.unknown()).optional().nullable(),
});
export type CreateTemplateDto = z.infer<typeof CreateTemplateSchema>;

export const CreateCampaignSchema = z.object({
  name: z.string().min(1).max(180),
  templateId: z.string().uuid(),
  targetAllLeads: z.boolean().default(false),
  listIds: z.array(z.string().uuid()).default([]),
  senderIds: z.array(z.string().uuid()).min(1),
  trackOpens: z.boolean().default(true),
  trackClicks: z.boolean().default(true),
  enableHoneypot: z.boolean().default(true),
  minDelaySeconds: z.number().int().min(0).max(3600).default(30),
  scheduledAt: z.string().datetime().optional().nullable(),
});
export type CreateCampaignDto = z.infer<typeof CreateCampaignSchema>;

export const CursorPaginationSchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  search: z.string().max(200).optional(),
});
export type CursorPaginationQuery = z.infer<typeof CursorPaginationSchema>;

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalEstimate?: number;
}
