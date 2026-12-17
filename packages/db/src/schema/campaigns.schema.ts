import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { WarmupDayRule } from '@mailforge/shared';
import { leads, workspaces } from './core.schema';

export const warmupPlans = pgTable(
  'warmup_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isShared: boolean('is_shared').notNull().default(false),
    startDailyCap: integer('start_daily_cap').notNull().default(5),
    dailyIncrement: integer('daily_increment').notNull().default(5),
    maxDailyCap: integer('max_daily_cap').notNull().default(50),
    customSchedule: jsonb('custom_schedule').$type<WarmupDayRule[]>().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceIdx: index('warmup_plans_workspace_idx').on(t.workspaceId),
  }),
);

export const senderAccounts = pgTable(
  'sender_accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    fromName: text('from_name').notNull(),
    fromEmail: text('from_email').notNull(),
    replyToEmail: text('reply_to_email'),
    trackingDomain: text('tracking_domain'),
    encryptedCredentials: text('encrypted_credentials').notNull(),
    dailyLimit: integer('daily_limit').notNull().default(50),
    warmupEnabled: boolean('warmup_enabled').notNull().default(true),
    warmupPlanId: uuid('warmup_plan_id').references(() => warmupPlans.id, {
      onDelete: 'set null',
    }),
    warmupDay: integer('warmup_day').notNull().default(1),
    healthScore: integer('health_score').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
    physicalMailboxKey: text('physical_mailbox_key'),
    cooldownUntil: timestamp('cooldown_until', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceEmailUniq: uniqueIndex('senders_workspace_email_uniq').on(t.workspaceId, t.fromEmail),
  }),
);

export const templates = pgTable(
  'templates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    subject: text('subject').notNull(),
    editorMode: text('editor_mode').notNull().default('visual'),
    htmlContent: text('html_content').notNull(),
    textContent: text('text_content'),
    designJson: jsonb('design_json').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceIdx: index('templates_workspace_idx').on(t.workspaceId),
  }),
);

export const campaigns = pgTable(
  'campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id'),
    followStopped: boolean('follow_stopped').notNull().default(false),
    followParent: uuid('follow_parent'),
    nextReconcileAt: timestamp('next_reconcile_at', { withTimezone: true }),
    dispatchCompletedAt: timestamp('dispatch_completed_at', { withTimezone: true }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    templateId: uuid('template_id')
      .references(() => templates.id, { onDelete: 'restrict' }),
    targetAllLeads: boolean('target_all_leads').notNull().default(false),
    lastSubmissionAt: timestamp('last_submission_at', { withTimezone: true }),
    audienceMode: text('audience_mode').notNull().default('snapshot'),
    lastEnrolledEventSeq: bigint('last_enrolled_event_seq', { mode: 'number' }).notNull().default(0),
    listIds: jsonb('list_ids').$type<string[]>().notNull().default([]),
    senderIds: jsonb('sender_ids').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('draft'),
    trackOpens: boolean('track_opens').notNull().default(true),
    trackClicks: boolean('track_clicks').notNull().default(true),
    enableHoneypot: boolean('enable_honeypot').notNull().default(true),
    minDelaySeconds: integer('min_delay_seconds').notNull().default(5),
    totalRecipients: integer('total_recipients').notNull().default(0),
    sentCount: integer('sent_count').notNull().default(0),
    humanOpenCount: integer('human_open_count').notNull().default(0),
    botOpenCount: integer('bot_open_count').notNull().default(0),
    humanClickCount: integer('human_click_count').notNull().default(0),
    botClickCount: integer('bot_click_count').notNull().default(0),
    replyCount: integer('reply_count').notNull().default(0),
    bounceCount: integer('bounce_count').notNull().default(0),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceStatusIdx: index('campaigns_workspace_status_idx').on(t.workspaceId, t.status),
  }),
);

/**
 * Multi-step follow-up sequences & A/B testing variants per campaign.
 */
export const campaignSteps = pgTable(
  'campaign_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    stepOrder: integer('step_order').notNull().default(1),
    variantLabel: text('variant_label').notNull().default('A'), // A | B
    weightPercent: integer('weight_percent').notNull().default(100),
    waitDaysAfterPrev: integer('wait_days_after_prev').notNull().default(0),
    templateId: uuid('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'restrict' }),
    stopOnReply: boolean('stop_on_reply').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    campaignStepIdx: index('campaign_steps_campaign_order_idx').on(t.campaignId, t.stepOrder),
  }),
);

export const campaignRecipients = pgTable(
  'campaign_recipients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    senderId: uuid('sender_id').references(() => senderAccounts.id, { onDelete: 'set null' }),
    currentStepOrder: integer('current_step_order').notNull().default(1),
    variantAssigned: text('variant_assigned').notNull().default('A'),
    messageIdHeader: text('message_id_header'),
    providerMessageId: text('provider_message_id'),
    status: text('status').notNull().default('queued'),
    honeypotTriggered: boolean('honeypot_triggered').notNull().default(false),
    errorMessage: text('error_message'),
    smtpRetryCount: integer('smtp_retry_count').notNull().default(0),
    scheduledSendAt: timestamp('scheduled_send_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
    waitReason: text('wait_reason'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    campaignLeadUniq: uniqueIndex('campaign_recipients_campaign_lead_uniq').on(
      t.campaignId,
      t.leadId,
    ),
    leadSentIdx: index('campaign_recipients_lead_sent_idx')
      .on(t.leadId, t.sentAt.desc(), t.id.desc()).where(sql`${t.sentAt} IS NOT NULL`),
    messageIdIdx: index('campaign_recipients_message_id_idx').on(t.messageIdHeader),
    statusIdx: index('campaign_recipients_status_idx').on(t.campaignId, t.status),
  }),
);
