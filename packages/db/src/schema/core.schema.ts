import {
  bigserial,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const workspaces = pgTable('workspaces', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const contactIdentities = pgTable('contact_identities', {
  id: uuid('id').defaultRandom().primaryKey(),
  canonicalEmail: text('canonical_email').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    authUserId: text('auth_user_id'),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    name: text('name').notNull(),
    role: text('role').notNull().default('owner'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceIdx: index('users_workspace_idx').on(t.workspaceId),
  }),
);

export const leads = pgTable(
  'leads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id'),
    pool: text('pool').notNull().default('bulk'),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    identityId: uuid('identity_id')
      .references(() => contactIdentities.id, { onDelete: 'restrict' }),
    email: text('email').notNull(),
    firstName: text('first_name'),
    lastName: text('last_name'),
    company: text('company'),
    website: text('website'),
    phone: text('phone'),
    status: text('status').notNull().default('active'),
    customFields: jsonb('custom_fields')
      .$type<Record<string, string | number | boolean | null>>()
      .notNull()
      .default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspacePoolEmailUniq: uniqueIndex('leads_workspace_pool_email_uniq').on(t.workspaceId, t.pool, t.email),
    workspacePoolIdentityUniq: uniqueIndex('leads_workspace_pool_identity_uniq').on(t.workspaceId, t.pool, t.identityId),
    identityIdx: index('leads_identity_idx').on(t.identityId),
    workspaceCursorIdx: index('leads_workspace_id_idx').on(t.workspaceId, t.id),
    statusIdx: index('leads_status_idx').on(t.workspaceId, t.status),
  }),
);

export const lists = pgTable(
  'lists',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id'),
    pool: text('pool').notNull().default('bulk'),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceIdx: index('lists_workspace_idx').on(t.workspaceId),
  }),
);

export const listLeads = pgTable(
  'list_leads',
  {
    listId: uuid('list_id')
      .notNull()
      .references(() => lists.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    addedAt: timestamp('added_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.listId, t.leadId] }),
    leadIdx: index('list_leads_lead_idx').on(t.leadId),
  }),
);

/**
 * Global Do-Not-Contact / Suppression table (blocks emails or entire domains across all campaigns).
 */
export const suppressionEntries = pgTable(
  'suppression_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    pattern: text('pattern').notNull(), // exact email or "@domain.com"
    reason: text('reason').notNull().default('manual'), // unsubscribe | bounce | complaint | manual
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspacePatternUniq: uniqueIndex('suppression_ws_pattern_uniq').on(t.workspaceId, t.pattern),
  }),
);

export const contactEnrollmentEvents = pgTable(
  'contact_enrollment_events',
  {
    seq: bigserial('seq', { mode: 'number' }).primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    ownerId: uuid('owner_id'),
    eventType: text('event_type').notNull().default('upsert'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    workspaceSeqIdx: index('contact_enrollment_events_ws_seq_idx').on(t.workspaceId, t.seq),
  }),
);

export const workspaceClientRoutes = pgTable('workspace_client_routes', {
  workspaceId: uuid('workspace_id')
    .primaryKey()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  clientUserId: uuid('client_user_id').references(() => users.id, { onDelete: 'set null' }),
  handoffEmail: text('handoff_email'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
