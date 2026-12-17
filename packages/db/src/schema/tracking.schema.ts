import { boolean, index, integer, pgTable, primaryKey, uniqueIndex, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaignRecipients, campaigns, senderAccounts, templates } from './campaigns.schema';
import { leads, users, workspaces } from './core.schema';

export const trackingEvents = pgTable(
  'tracking_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id').notNull(),
    campaignId: uuid('campaign_id').notNull(),
    recipientId: uuid('recipient_id').notNull(),
    eventType: text('event_type').notNull(),
    classification: text('classification').notNull().default('human'),
    botReason: text('bot_reason'),
    targetUrl: text('target_url'),
    userAgent: text('user_agent'),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    campaignEventIdx: index('tracking_events_campaign_type_idx').on(
      t.campaignId,
      t.eventType,
      t.classification,
    ),
    recipientIdx: index('tracking_events_recipient_idx').on(t.recipientId),
  }),
);

export const replies = pgTable(
  'replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
    templateId: uuid('template_id').references(() => templates.id, { onDelete: 'set null' }),
    recipientId: uuid('recipient_id').references(() => campaignRecipients.id, {
      onDelete: 'set null',
    }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    senderId: uuid('sender_id').references(() => senderAccounts.id, { onDelete: 'set null' }),
    fromEmail: text('from_email').notNull(),
    subject: text('subject').notNull(),
    bodyText: text('body_text').notNull(),
    bodyHtml: text('body_html'),
    inReplyTo: text('in_reply_to'),
    providerThreadId: text('provider_thread_id'),
    category: text('category').notNull().default('uncategorized'),
    isRead: boolean('is_read').notNull().default(false),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    uniboxFilterIdx: index('replies_unibox_filter_idx').on(
      t.workspaceId,
      t.campaignId,
      t.templateId,
      t.receivedAt,
    ),
  }),
);

export const replyReadStates = pgTable('reply_read_states', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  replyId: uuid('reply_id').notNull().references(() => replies.id, { onDelete: 'cascade' }),
  isRead: boolean('is_read').notNull(),
  revision: integer('revision').notNull().default(1),
}, (t) => ({
  pk: primaryKey({ columns: [t.workspaceId, t.userId, t.replyId] }),
}));

export const qualifiedLeads = pgTable('qualified_leads', {
  id: uuid('id').defaultRandom().primaryKey(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id, { onDelete: 'cascade' }),
  leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'restrict' }),
  replyId: uuid('reply_id').references(() => replies.id, { onDelete: 'set null' }),
  campaignId: uuid('campaign_id').references(() => campaigns.id, { onDelete: 'set null' }),
  qualifiedBy: uuid('qualified_by').references(() => users.id, { onDelete: 'set null' }),
  routedToUserId: uuid('routed_to_user_id').references(() => users.id, { onDelete: 'set null' }),
  routedToEmail: text('routed_to_email'),
  handoffStatus: text('handoff_status').notNull().default('held_missing_route'),
  notificationStatus: text('notification_status').notNull().default('pending'),
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  unsentCancelledCount: integer('unsent_cancelled_count').notNull().default(0),
  priorSentCount: integer('prior_sent_count').notNull().default(0),
  previousStatus: text('previous_status'),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  qualifiedAt: timestamp('qualified_at', { withTimezone: true }).defaultNow().notNull(),
}, t => ({
  uniqueLead: uniqueIndex('qualified_leads_workspace_lead_idx').on(t.workspaceId, t.leadId),
  workspaceCursor: index('qualified_leads_workspace_id_idx').on(t.workspaceId, t.id),
}));
