import { boolean, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { campaignRecipients, campaigns, senderAccounts, templates } from './campaigns.schema';
import { leads, workspaces } from './core.schema';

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
