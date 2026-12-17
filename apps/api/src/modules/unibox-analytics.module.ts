import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import {
  campaigns,
  executiveGrant,
  executiveReplyScope,
  campaignRecipients,
  leads,
  listLeads,
  lists,
  qualifiedLeads,
  finishMailboxSend,
  reserveMailboxSend,
  releaseMailboxSend,
  replies,
  replyReadStates,
  senderAccounts,
  suppressionEntries,
  templates,
  trackingEvents,
  users,
  warmupPlans,
} from '@mailforge/db';
import { createEmailProvider, SmtpRejectionError } from '@mailforge/providers';
import {
  decryptSecret,
  normalizeEmailAddress,
  resolveWarmupDailyCap,
  serializeCsvRecords,
  type ProviderType,
} from '@mailforge/shared';
import { and, desc, eq, gt, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { z } from 'zod';
import { parseWithZod, WorkspaceId, WorkspaceUserId, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

@Injectable()
export class UniboxAnalyticsService {
  private readonly encryptionKey =
    process.env.CREDENTIALS_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  constructor(private readonly infra: InfraService) {}

  async listReplies(
    workspaceId: string,
    userId: string,
    filters: {
      campaignId?: string;
      templateId?: string;
      senderId?: string;
      category?: string;
      unreadOnly?: boolean;
      search?: string;
    },
    ownerId?: string,
    campaignOwner?: string,
  ) {
    const conditions = [
      eq(replies.workspaceId, workspaceId),
      sql`lower(${replies.fromEmail}) NOT LIKE 'mailer-daemon@%' AND lower(${replies.fromEmail}) NOT LIKE 'mail-daemon@%' AND lower(${replies.fromEmail}) NOT LIKE 'postmaster@%'`,
    ];
    if (ownerId) conditions.push(executiveReplyScope(workspaceId, ownerId));
    if (campaignOwner) conditions.push(sql`EXISTS (SELECT 1 FROM campaigns c
      WHERE c.id = ${replies.campaignId} AND c.workspace_id = ${workspaceId} AND c.owner_id = ${campaignOwner})`);
    if (filters.campaignId) conditions.push(eq(replies.campaignId, filters.campaignId));
    if (filters.templateId) conditions.push(eq(replies.templateId, filters.templateId));
    if (filters.senderId) conditions.push(eq(replies.senderId, filters.senderId));
    if (filters.category) conditions.push(eq(replies.category, filters.category));
    if (filters.unreadOnly) conditions.push(sql`coalesce(${replyReadStates.isRead}, false) = false`);
    if (filters.search?.trim()) {
      const pattern = `%${filters.search.trim()}%`;
      conditions.push(
        or(
          ilike(replies.fromEmail, pattern),
          ilike(replies.subject, pattern),
          ilike(replies.bodyText, pattern),
        )!,
      );
    }

    const rows = await this.infra.db
      .select({
        reply: replies,
        state: replyReadStates,
        leadFirstName: leads.firstName,
        leadLastName: leads.lastName,
        leadCompany: leads.company,
        leadCustomFields: leads.customFields,
        campaignName: campaigns.name,
        templateName: templates.name,
        senderEmail: senderAccounts.fromEmail,
      })
      .from(replies)
      .leftJoin(replyReadStates, and(
        eq(replyReadStates.workspaceId, workspaceId),
        eq(replyReadStates.userId, userId),
        eq(replyReadStates.replyId, replies.id),
      ))
      .leftJoin(leads, and(eq(leads.id, replies.leadId), eq(leads.workspaceId, workspaceId)))
      .leftJoin(campaigns, and(eq(campaigns.id, replies.campaignId), eq(campaigns.workspaceId, workspaceId)))
      .leftJoin(templates, and(eq(templates.id, replies.templateId), eq(templates.workspaceId, workspaceId)))
      .leftJoin(senderAccounts, and(eq(senderAccounts.id, replies.senderId), eq(senderAccounts.workspaceId, workspaceId)))
      .where(and(...conditions))
      .orderBy(desc(replies.receivedAt))
      .limit(100);

    return rows.map(({
      reply: row,
      state,
      leadFirstName,
      leadLastName,
      leadCompany,
      leadCustomFields,
      campaignName,
      templateName,
      senderEmail,
    }) => {
      const full = leadCustomFields?.full_name;
      const computedName = typeof full === 'string' && full.trim()
        ? full.trim()
        : [leadFirstName, leadLastName].filter(Boolean).join(' ').trim();
      return {
        ...row,
        isRead: state?.isRead ?? false,
        readRevision: state?.revision ?? 0,
        leadName: computedName || row.fromEmail,
        company: leadCompany ?? '',
        campaignName: campaignName ?? '',
        templateName: templateName ?? '',
        senderEmail: senderEmail ?? '',
        snippet: row.bodyText?.slice(0, 160) ?? '',
        messages: [{ id: row.id, direction: 'inbound', sender: row.fromEmail, body: row.bodyText ?? '', sentAt: row.receivedAt }],
      };
    });
  }

  async qualifyLead(workspaceId: string, userId: string, replyId: string, interested = false, ownerId?: string) {
    return this.infra.db.transaction(async tx => {
      const [reply] = await tx.select().from(replies)
        .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, replyId), ownerId ? executiveReplyScope(workspaceId, ownerId) : undefined));
      if (!reply?.leadId) throw new NotFoundException('Reply has no matched prospect');
      const leadScope = and(eq(leads.workspaceId, workspaceId), eq(leads.id, reply.leadId));
      const [lead] = await tx.select().from(leads).where(leadScope).for('update');
      if (!lead || (ownerId && (lead.ownerId !== ownerId || lead.status === 'qualified'))) throw new NotFoundException('Prospect not found');
      const qualifications = and(eq(qualifiedLeads.workspaceId, workspaceId), eq(qualifiedLeads.leadId, lead.id));
      const [previous] = await tx.select().from(qualifiedLeads).where(qualifications).for('update');

      if (previous && !previous.reversedAt) {
        if (interested) {
          await tx.update(replies).set({ category: 'interested' })
            .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, replyId)));
        }
        return previous;
      }

      const routedToUserId = null;
      const routedToEmail = null;
      const handoffStatus = 'admin_only';
      const notificationStatus = 'not_configured';

      const priorSentResult = await tx.execute<{ count: number }>(sql`
        SELECT count(*)::int AS count FROM campaign_recipients
        WHERE lead_id = ${lead.id} AND status IN ('sent', 'delivered')
      `);
      const priorSentCount = priorSentResult.rows[0]?.count ?? 0;

      const cancelled = await tx.update(campaignRecipients).set({ status: 'skipped', errorMessage: 'Prospect qualified' })
        .where(and(
          eq(campaignRecipients.leadId, lead.id),
          inArray(campaignRecipients.status, ['queued', 'needs_review']),
          sql`NOT EXISTS (SELECT 1 FROM mailbox_send_ledger m WHERE m.outbound_id = 'campaign-' || ${campaignRecipients.id})`,
        ))
        .returning({ id: campaignRecipients.id });
      const unsentCancelledCount = cancelled.length;

      const details = {
        replyId,
        campaignId: reply.campaignId,
        qualifiedBy: userId,
        previousStatus: lead.status,
        routedToUserId,
        routedToEmail,
        handoffStatus,
        notificationStatus,
        unsentCancelledCount,
        priorSentCount,
      };
      const [created] = previous
        ? await tx.update(qualifiedLeads).set({ ...details, reversedAt: null, qualifiedAt: new Date() })
            .where(qualifications).returning()
        : await tx.insert(qualifiedLeads).values({ ...details, workspaceId, leadId: lead.id }).returning();
      if (interested) await tx.update(replies).set({ category: 'interested' })
        .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, replyId)));
      if (created) {
        await tx.execute(sql`
          INSERT INTO qualification_history (qualification_id, actor_id, action, details)
          VALUES (${created.id}, ${userId}, 'qualified', ${JSON.stringify({ handoffStatus, routedToUserId, routedToEmail, unsentCancelledCount, priorSentCount })}::jsonb)
        `);
        // Transfer custody to the admin without leaving links to a private list.
        if (lead.ownerId) await tx.delete(listLeads).where(eq(listLeads.leadId, lead.id));
        await tx.update(leads).set({ ownerId: null, status: 'qualified', updatedAt: new Date() }).where(leadScope);
      }
      return created ?? previous;
    });
  }

  async reverseQualification(workspaceId: string, userId: string, id: string) {
    return this.infra.db.transaction(async tx => {
      const scope = and(eq(qualifiedLeads.workspaceId, workspaceId), eq(qualifiedLeads.id, id));
      const [qualification] = await tx.select().from(qualifiedLeads).where(scope);
      if (!qualification) throw new NotFoundException('Qualification not found');
      const leadScope = and(eq(leads.workspaceId, workspaceId), eq(leads.id, qualification.leadId));
      await tx.select({ id: leads.id }).from(leads).where(leadScope).for('update');
      const [reversed] = await tx.update(qualifiedLeads).set({ reversedAt: new Date(), handoffStatus: 'reversed' })
        .where(and(scope, isNull(qualifiedLeads.reversedAt))).returning();
      if (reversed) {
        await tx.delete(listLeads).where(and(
          eq(listLeads.leadId, qualification.leadId),
          sql`EXISTS (SELECT 1 FROM ${lists} WHERE ${lists.id} = ${listLeads.listId}
            AND (${lists.workspaceId} <> ${workspaceId} OR ${lists.ownerId} IS NOT NULL))`,
        ));
        await tx.update(leads).set({ ownerId: null, status: reversed.previousStatus ?? 'inactive', updatedAt: new Date() })
          .where(and(leadScope, eq(leads.status, 'qualified')));
        await tx.execute(sql`INSERT INTO qualification_history (qualification_id, actor_id, action)
          VALUES (${id}, ${userId}, 'reversed')`);
      }
      return { id, reversed: true };
    });
  }

  async qualificationHistory(workspaceId: string, id: string) {
    const result = await this.infra.db.execute(sql`
      SELECT h.action, h.actor_id, h.occurred_at, h.details FROM qualification_history h
      JOIN qualified_leads q ON q.id = h.qualification_id
      WHERE q.workspace_id = ${workspaceId} AND q.id = ${id}
      ORDER BY h.occurred_at, h.id
    `);
    return result.rows;
  }

  async leadCounts(member: WorkspaceMember, date?: string) {
    const self = member.role === 'executive';
    const { rows } = await this.infra.pool.query(
      `WITH anchor AS (
        SELECT coalesce($2::date, (now() AT TIME ZONE 'Asia/Kolkata')::date) AS d
      ), marks AS (
        SELECT qualified_by, (qualified_at AT TIME ZONE 'Asia/Kolkata')::date AS marked
        FROM qualified_leads
        WHERE workspace_id=$1 AND reversed_at IS NULL AND ($3::uuid IS NULL OR qualified_by=$3)
      )
      SELECT u.id, u.name, u.email,
        count(m.marked) FILTER (WHERE m.marked=a.d)::int AS day,
        count(m.marked) FILTER (WHERE date_trunc('week',m.marked::timestamp)=date_trunc('week',a.d::timestamp))::int AS week,
        count(m.marked) FILTER (WHERE date_trunc('month',m.marked::timestamp)=date_trunc('month',a.d::timestamp))::int AS month,
        count(m.marked)::int AS total
      FROM users u CROSS JOIN anchor a LEFT JOIN marks m ON m.qualified_by=u.id
      WHERE u.workspace_id=$1 AND ($3::uuid IS NULL OR u.id=$3) AND u.role IN ('owner','admin','executive')
      GROUP BY u.id ORDER BY u.name, u.id`,
      [member.workspaceId, date ?? null, self ? member.id : member.selectedExecutiveId ?? null],
    );
    return self ? rows.map(({ day, week, month, total }) => ({ day, week, month, total })) : rows;
  }

  listQualifiedLeads(member: WorkspaceMember, cursor?: string) {
    return this.infra.db.select({
      id: qualifiedLeads.id,
      qualifiedAt: qualifiedLeads.qualifiedAt,
      qualifiedBy: qualifiedLeads.qualifiedBy,
      markedBy: users.name,
      handoffStatus: qualifiedLeads.handoffStatus,
      routedToUserId: qualifiedLeads.routedToUserId,
      routedToEmail: qualifiedLeads.routedToEmail,
      notificationStatus: qualifiedLeads.notificationStatus,
      unsentCancelledCount: qualifiedLeads.unsentCancelledCount,
      priorSentCount: qualifiedLeads.priorSentCount,
      email: leads.email,
      firstName: leads.firstName,
      lastName: leads.lastName,
      company: leads.company,
      campaignName: campaigns.name,
      subject: replies.subject,
      message: replies.bodyText,
    }).from(qualifiedLeads)
      .innerJoin(leads, and(eq(leads.id, qualifiedLeads.leadId), eq(leads.workspaceId, member.workspaceId)))
      .leftJoin(users, and(eq(users.id, qualifiedLeads.qualifiedBy), eq(users.workspaceId, member.workspaceId)))
      .leftJoin(campaigns, and(eq(campaigns.id, qualifiedLeads.campaignId), eq(campaigns.workspaceId, member.workspaceId)))
      .leftJoin(replies, and(eq(replies.id, qualifiedLeads.replyId), eq(replies.workspaceId, member.workspaceId)))
      .where(and(
        eq(qualifiedLeads.workspaceId, member.workspaceId),
        isNull(qualifiedLeads.reversedAt),
        member.selectedExecutiveId ? eq(qualifiedLeads.qualifiedBy, member.selectedExecutiveId) : undefined,
        cursor ? gt(qualifiedLeads.id, cursor) : undefined,
      ))
      .orderBy(qualifiedLeads.id).limit(100);
  }

  async *exportQualifiedLeads(member: WorkspaceMember) {
    const headers = ['mobile_number', 'email_address', 'name', 'business_name', 'website', 'address', 'time_zone'];
    headers.push('marked_by', 'marked_by_email', 'marked_at_utc');
    yield headers.join(',') + '\r\n';
    let cursor: string | undefined;

    for (;;) {
      const page: Array<{
        id: string;
        lead: typeof leads.$inferSelect;
        markedBy: string | null;
        markedEmail: string | null;
        markedAt: Date;
      }> = await this.infra.db.select({ id: qualifiedLeads.id, lead: leads,
        markedBy: users.name, markedEmail: users.email, markedAt: qualifiedLeads.qualifiedAt }).from(qualifiedLeads)
        .leftJoin(users, and(eq(users.id, qualifiedLeads.qualifiedBy), eq(users.workspaceId, member.workspaceId)))
        .innerJoin(leads, and(eq(leads.id, qualifiedLeads.leadId), eq(leads.workspaceId, member.workspaceId)))
        .where(and(
          eq(qualifiedLeads.workspaceId, member.workspaceId),
          isNull(qualifiedLeads.reversedAt),
          member.selectedExecutiveId ? eq(qualifiedLeads.qualifiedBy, member.selectedExecutiveId) : undefined,
          cursor ? gt(qualifiedLeads.id, cursor) : undefined,
        ))
        .orderBy(qualifiedLeads.id).limit(500);
      if (!page.length) return;
      cursor = page[page.length - 1].id;

      const rows: Array<Record<string, string>> = [];
      for (const { lead, markedBy, markedEmail, markedAt } of page) {
        const fields = new Map(Object.entries(lead.customFields ?? {}).map(([key, value]) =>
          [key.toLowerCase().replace(/[^a-z0-9]/g, ''), typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''],
        ));
        const phone = lead.phone?.trim() || fields.get('mobilenumber') || fields.get('mobile') || fields.get('phone');
        const company = lead.company?.trim() || fields.get('businessname') || fields.get('company');
        const email = lead.email.trim();
        const record = {
          mobile_number: phone ?? '',
          email_address: email,
          name: fields.get('fullname') || [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim(),
          business_name: company ?? '',
          marked_by: markedBy ?? '', marked_by_email: markedEmail ?? '', marked_at_utc: markedAt.toISOString(),
          website: lead.website?.trim() || fields.get('website') || '',
          address: fields.get('address') || fields.get('businessaddress') || '',
          time_zone: fields.get('timezone') || fields.get('tz') || '',
        };
        rows.push(Object.fromEntries(Object.entries(record).map(([key, value]) =>
          [key, /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value],
        )));
      }
      if (rows.length) {
        const csv = serializeCsvRecords(headers, rows);
        yield csv.slice(csv.indexOf('\n') + 1) + '\r\n';
      }
    }
  }

  async updateReply(workspaceId: string, userId: string, id: string, body: unknown, ownerId?: string) {
    const patch = parseWithZod(z.object({
      isRead: z.boolean().optional(),
      category: z.enum(['interested', 'out_of_office', 'not_interested', 'unsubscribe']).optional(),
    }).strict().refine(value => (value.isRead === undefined) !== (value.category === undefined)), body);

    if (patch.category === 'interested' && patch.isRead === undefined) {
      await this.qualifyLead(workspaceId, userId, id, true, ownerId);
      return { id, category: patch.category };
    }

    return this.infra.db.transaction(async tx => {
      const condition = and(eq(replies.workspaceId, workspaceId), eq(replies.id, id),
        ownerId ? executiveReplyScope(workspaceId, ownerId) : undefined);
      const [reply] = await tx.select({ id: replies.id, category: replies.category, fromEmail: replies.fromEmail })
        .from(replies).where(condition).for('key share');
      if (!reply) throw new NotFoundException('Reply not found');

      if (patch.category !== undefined) {
        await tx.update(replies).set({ category: patch.category }).where(condition);
      }
      if (patch.category === 'unsubscribe') {
        await tx.insert(suppressionEntries).values({
          workspaceId,
          pattern: reply.fromEmail.trim().toLowerCase(),
          reason: 'unsubscribe',
        }).onConflictDoNothing();
      }
      if (patch.isRead === undefined) return { id, category: patch.category };
      const [state] = await tx.insert(replyReadStates)
        .values({ workspaceId, userId, replyId: id, isRead: patch.isRead })
        .onConflictDoUpdate({
          target: [replyReadStates.workspaceId, replyReadStates.userId, replyReadStates.replyId],
          set: { isRead: patch.isRead, revision: sql`${replyReadStates.revision} + 1` },
        })
        .returning();
      return { id, category: patch.category ?? reply.category, isRead: state.isRead, readRevision: state.revision };
    });
  }

  /** Send from the original mailbox, or defer until its rolling quota opens. */
  async respondToReply(workspaceId: string, userId: string, replyId: string, bodyHtml: string, ownerId?: string) {
    if (!bodyHtml?.trim()) throw new BadRequestException('Reply message cannot be empty');

    const [reply] = await this.infra.db
      .select()
      .from(replies)
      .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, replyId), ownerId ? executiveReplyScope(workspaceId, ownerId) : undefined));
    if (!reply) throw new NotFoundException('Reply not found');
    if (!reply.senderId) throw new BadRequestException('No sender account linked to this thread');

    const [sender] = await this.infra.db
      .select()
      .from(senderAccounts)
      .where(and(eq(senderAccounts.id, reply.senderId), eq(senderAccounts.workspaceId, workspaceId), ownerId ? executiveGrant(workspaceId, ownerId, 'sender', senderAccounts.id) : undefined));
    if (!sender || !sender.isActive) throw new NotFoundException('Active sender account not found');

    const address = reply.fromEmail.trim().toLowerCase();
    const [suppressed] = await this.infra.db.select({ id: suppressionEntries.id }).from(suppressionEntries)
      .where(and(
        eq(suppressionEntries.workspaceId, workspaceId),
        inArray(suppressionEntries.pattern, [address, `@${address.split('@')[1]}`]),
      )).limit(1);
    if (suppressed) throw new BadRequestException('This recipient is suppressed');

    // Resolve sender's effective daily cap (warmup cap or sender dailyLimit)
    let effectiveCap = sender.dailyLimit;
    if (sender.warmupEnabled && sender.warmupPlanId) {
      const [plan] = await this.infra.db
        .select()
        .from(warmupPlans)
        .where(eq(warmupPlans.id, sender.warmupPlanId));
      if (plan) {
        effectiveCap = Math.min(effectiveCap, resolveWarmupDailyCap(plan, sender.warmupDay));
      }
    }

    const rawCreds = JSON.parse(
      decryptSecret(sender.encryptedCredentials, this.encryptionKey),
    ) as Record<string, unknown>;
    const adapter = createEmailProvider(sender.provider as ProviderType, rawCreds);

    const domain = sender.fromEmail.split('@')[1] ?? 'mailforge.local';
    const messageIdHeader = `<mf-reply-${randomUUID().slice(0, 12)}@${domain}>`;
    const subject = reply.subject.toLowerCase().startsWith('re:')
      ? reply.subject
      : `Re: ${reply.subject}`;

    const outboundId = `reply-${randomUUID()}`;
    const reservation = await reserveMailboxSend(this.infra.db, sender.id, outboundId, effectiveCap);
    const enqueueReply = async (nextSlot: Date) => {
      const delayMs = Math.max(1000, nextSlot.getTime() - Date.now());

      const job = await this.infra.queues.emailSend.add(
        'priority-reply',
        {
          workspaceId,
          ownerId,
          outboundId,
          replyId,
          senderId: sender.id,
          toEmail: reply.fromEmail,
          subject,
          bodyHtml,
          inReplyTo: reply.inReplyTo ?? undefined,
        },
        {
          priority: 1,
          delay: delayMs,
          jobId: outboundId,
          attempts: 4,
          backoff: { type: 'exponential', delay: 30_000 },
        },
      );

      await this.updateReply(workspaceId, userId, replyId, { isRead: true });

      return {
        ok: true,
        scheduled: true,
        priority: 1,
        scheduledFor: nextSlot.toISOString(),
        senderEmail: sender.fromEmail,
        jobId: job.id,
      };
    };
    if (reservation.state === 'waiting') return enqueueReply(reservation.nextSendAt);
    if (reservation.state !== 'reserved') throw new BadRequestException('Sender is unavailable');

    let sent: Awaited<ReturnType<typeof adapter.send>>;
    try {
      sent = await adapter.send({
        fromName: sender.fromName,
        fromEmail: sender.fromEmail,
        toEmail: reply.fromEmail,
        subject,
        html: bodyHtml,
        messageIdHeader,
        inReplyTo: reply.inReplyTo ?? undefined,
        references: reply.inReplyTo ? [reply.inReplyTo] : undefined,
      });
    } catch (error) {
      if (error instanceof SmtpRejectionError) {
        await releaseMailboxSend(this.infra.db, outboundId);
        if (error.retryable) return enqueueReply(new Date(Date.now() + 30_000));
        throw new BadRequestException(error.message);
      }
      await finishMailboxSend(this.infra.db, outboundId);
      throw new BadRequestException('Provider acceptance could not be confirmed. Review the mailbox before sending again.');
    }
    await finishMailboxSend(this.infra.db, outboundId, sent.acceptedAt);

    await this.updateReply(workspaceId, userId, replyId, { isRead: true });

    return {
      ok: true,
      scheduled: false,
      senderEmail: sender.fromEmail,
      providerMessageId: sent.providerMessageId,
      sentAt: sent.acceptedAt,
    };
  }

  async getOverviewKpis(workspaceId: string, ownerId?: string) {
    const [agg] = await this.infra.db
      .select({
        totalSent: sql<number>`coalesce(sum(${campaigns.sentCount}), 0)::int`,
        humanOpens: sql<number>`coalesce(sum(${campaigns.humanOpenCount}), 0)::int`,
        botOpens: sql<number>`coalesce(sum(${campaigns.botOpenCount}), 0)::int`,
        humanClicks: sql<number>`coalesce(sum(${campaigns.humanClickCount}), 0)::int`,
        botClicks: sql<number>`coalesce(sum(${campaigns.botClickCount}), 0)::int`,
        replies: sql<number>`coalesce(sum(${campaigns.replyCount}), 0)::int`,
        bounces: sql<number>`coalesce(sum(${campaigns.bounceCount}), 0)::int`,
      })
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));

    const [unsubAgg] = await this.infra.db
      .select({
        unsubscribes: sql<number>`count(DISTINCT ${trackingEvents.recipientId})::int`,
      })
      .from(trackingEvents)
      .innerJoin(campaigns, eq(campaigns.id, trackingEvents.campaignId))
      .innerJoin(campaignRecipients, eq(campaignRecipients.id, trackingEvents.recipientId))
      .innerJoin(leads, eq(leads.id, campaignRecipients.leadId))
      .where(and(
        eq(trackingEvents.workspaceId, workspaceId),
        eq(campaigns.workspaceId, workspaceId),
        eq(trackingEvents.eventType, 'unsubscribe'),
        sql`EXISTS (
          SELECT 1 FROM suppression_entries se
          WHERE se.workspace_id = ${workspaceId}
            AND se.reason = 'unsubscribe'
            AND se.pattern IN (lower(${leads.email}), '@' || split_part(lower(${leads.email}), '@', 2))
        )`,
        ownerId ? eq(campaigns.ownerId, ownerId) : undefined,
      ));

    const sent = agg?.totalSent ?? 0;
    const unsubscribes = unsubAgg?.unsubscribes ?? 0;
    return {
      ...agg,
      unsubscribes,
      verifiedOpenRate: sent ? Number(((agg.humanOpens / sent) * 100).toFixed(2)) : 0,
      verifiedClickRate: sent ? Number(((agg.humanClicks / sent) * 100).toFixed(2)) : 0,
      replyRate: sent ? Number(((agg.replies / sent) * 100).toFixed(2)) : 0,
      bounceRate: sent ? Number(((agg.bounces / sent) * 100).toFixed(2)) : 0,
      unsubscribeRate: sent ? Number(((unsubscribes / sent) * 100).toFixed(2)) : 0,
      filteredBotEvents: (agg?.botOpens ?? 0) + (agg?.botClicks ?? 0),
    };
  }

  async getCampaignBreakdown(workspaceId: string, ownerId?: string) {
    const rows = await this.infra.db
      .select({
        id: campaigns.id,
        name: campaigns.name,
        status: campaigns.status,
        templateId: campaigns.templateId,
        templateName: templates.name,
        sentCount: campaigns.sentCount,
        humanOpenCount: campaigns.humanOpenCount,
        botOpenCount: campaigns.botOpenCount,
        humanClickCount: campaigns.humanClickCount,
        botClickCount: campaigns.botClickCount,
        replyCount: campaigns.replyCount,
        bounceCount: campaigns.bounceCount,
      })
      .from(campaigns)
      .leftJoin(templates, eq(campaigns.templateId, templates.id))
      .where(and(eq(campaigns.workspaceId, workspaceId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .orderBy(desc(campaigns.createdAt));

    return rows.map((row) => {
      const sent = row.sentCount || 0;
      return {
        ...row,
        templateName: row.templateName ?? 'Untitled Template',
        openRate: sent ? Number(((row.humanOpenCount / sent) * 100).toFixed(1)) : 0,
        clickRate: sent ? Number(((row.humanClickCount / sent) * 100).toFixed(1)) : 0,
        replyRate: sent ? Number(((row.replyCount / sent) * 100).toFixed(1)) : 0,
        bounceRate: sent ? Number(((row.bounceCount / sent) * 100).toFixed(1)) : 0,
        botFiltered: row.botOpenCount + row.botClickCount,
      };
    });
  }

  async getTemplateBreakdown(workspaceId: string, ownerId?: string) {
    const rows = await this.infra.db
      .select({
        templateId: templates.id,
        templateName: templates.name,
        subject: templates.subject,
        campaignsCount: sql<number>`count(${campaigns.id})::int`,
        totalSent: sql<number>`coalesce(sum(${campaigns.sentCount}), 0)::int`,
        humanOpens: sql<number>`coalesce(sum(${campaigns.humanOpenCount}), 0)::int`,
        humanClicks: sql<number>`coalesce(sum(${campaigns.humanClickCount}), 0)::int`,
        replies: sql<number>`coalesce(sum(${campaigns.replyCount}), 0)::int`,
        bounces: sql<number>`coalesce(sum(${campaigns.bounceCount}), 0)::int`,
      })
      .from(templates)
      .leftJoin(campaigns, and(eq(campaigns.templateId, templates.id), eq(campaigns.workspaceId, workspaceId),
        ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .where(and(eq(templates.workspaceId, workspaceId), ownerId ? executiveGrant(workspaceId, ownerId, 'template', templates.id) : undefined))
      .groupBy(templates.id, templates.name, templates.subject);

    return rows.map((row) => {
      const sent = row.totalSent || 0;
      return {
        ...row,
        openRate: sent ? Number(((row.humanOpens / sent) * 100).toFixed(1)) : 0,
        clickRate: sent ? Number(((row.humanClicks / sent) * 100).toFixed(1)) : 0,
        replyRate: sent ? Number(((row.replies / sent) * 100).toFixed(1)) : 0,
      };
    });
  }

  async getBotBreakdown(workspaceId: string, ownerId?: string) {
    return this.infra.db
      .select({
        classification: trackingEvents.classification,
        botReason: trackingEvents.botReason,
        count: sql<number>`count(*)::int`,
      })
      .from(trackingEvents)
      .innerJoin(campaigns, eq(campaigns.id, trackingEvents.campaignId))
      .where(and(eq(trackingEvents.workspaceId, workspaceId), eq(campaigns.workspaceId, workspaceId),
        ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .groupBy(trackingEvents.classification, trackingEvents.botReason);
  }
}

@Controller('unibox')
export class UniboxController {
  constructor(private readonly service: UniboxAnalyticsService) {}

  @Get('replies')
  listReplies(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Query('campaignId') campaignId?: string,
    @Query('templateId') templateId?: string,
    @Query('senderId') senderId?: string,
    @Query('category') category?: string,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listReplies(member.workspaceId, member.id, {
      campaignId,
      templateId,
      senderId,
      category,
      unreadOnly: unreadOnly === 'true',
      search,
    }, member.role === 'executive' ? member.id : undefined, member.selectedExecutiveId);
  }

  @Patch('replies/:id')
  updateReply(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.service.updateReply(member.workspaceId, member.id, id, body, member.role === 'executive' ? member.id : undefined);
  }

  @Get('lead-counts')
  counts(@WorkspaceMemberParam() member: WorkspaceMember, @Query('date') date?: string) {
    return this.service.leadCounts(member, parseWithZod(z.string().date().optional(), date));
  }

  @Get('qualified-leads/export.csv')
  exportQualified(@WorkspaceMemberParam() member: WorkspaceMember) {
    return new StreamableFile(Readable.from(this.service.exportQualifiedLeads(member)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="mailforge-qualified-leads.csv"',
    });
  }

  @Get('qualified-leads')
  listQualified(@WorkspaceMemberParam() member: WorkspaceMember, @Query('cursor') cursor?: string) {
    return this.service.listQualifiedLeads(member, parseWithZod(z.string().uuid().optional(), cursor));
  }

  @Post('qualified-leads/:id/reverse')
  reverse(@WorkspaceId() wsId: string, @WorkspaceUserId() userId: string, @Param('id') id: string, @Body() body: unknown) {
    parseWithZod(z.object({ destination: z.literal('admin-only') }).strict(), body);
    return this.service.reverseQualification(wsId, userId, parseWithZod(z.string().uuid(), id));
  }

  @Get('qualified-leads/:id/history')
  history(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.qualificationHistory(wsId, parseWithZod(z.string().uuid(), id));
  }

  @Post('replies/:id/qualify')
  qualify(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.qualifyLead(member.workspaceId, member.id, id, false, member.role === 'executive' ? member.id : undefined);
  }

  @Post('replies/:id/respond')
  respond(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body() body: { bodyHtml: string },
  ) {
    return this.service.respondToReply(member.workspaceId, member.id, id, body.bodyHtml, member.role === 'executive' ? member.id : undefined);
  }
}

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: UniboxAnalyticsService) {}

  @Get('overview')
  overview(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.getOverviewKpis(member.workspaceId, member.selectedExecutiveId);
  }

  @Get('by-campaign')
  byCampaign(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.getCampaignBreakdown(member.workspaceId, member.selectedExecutiveId);
  }

  @Get('by-template')
  byTemplate(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.getTemplateBreakdown(member.workspaceId, member.selectedExecutiveId);
  }

  @Get('bot-breakdown')
  botBreakdown(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.getBotBreakdown(member.workspaceId, member.selectedExecutiveId);
  }
}

@Module({
  controllers: [UniboxController, AnalyticsController],
  providers: [UniboxAnalyticsService],
  exports: [UniboxAnalyticsService],
})
export class UniboxAnalyticsModule {}
