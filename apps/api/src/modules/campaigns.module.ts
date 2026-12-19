import { Resolver } from 'node:dns/promises';
import { Query } from "@nestjs/common";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { campaignRecipients, campaigns, contactEnrollmentEvents, contactIdentities, executiveGrant, leads, lists, senderAccounts, suppressionEntries, templates, users } from '@mailforge/db';
import { validateEmailPreSend } from '@mailforge/email-engine';
import { CreateCampaignSchema, normalizeEmailAddress, type CreateCampaignDto } from '@mailforge/shared';
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

@Injectable()
export class CampaignsService {
  constructor(private readonly infra: InfraService) {}

  private async activeSenders(campaign:typeof campaigns.$inferSelect) {
    if (!campaign.senderIds?.length) return 0;
    const rows=await this.infra.db.select({id:senderAccounts.id}).from(senderAccounts)
      .where(and(eq(senderAccounts.workspaceId,campaign.workspaceId),eq(senderAccounts.isActive,true),
        inArray(senderAccounts.id,campaign.senderIds),
        campaign.ownerId ? executiveGrant(campaign.workspaceId,campaign.ownerId,'sender',senderAccounts.id) : undefined));
    return rows.length;
  }

  async retryFailed(workspaceId: string, campaignId: string, recipientId: string | null, ownerId?: string,
    recoverUnconfirmed = false) {
    const targetStatus = recoverUnconfirmed ? 'skipped' : 'failed';
    const targetReason = recoverUnconfirmed ? 'Verification failed: smtp_unconfirmed' : null;
    return this.infra.db.transaction(async tx => {
      const [campaign] = await tx.select({
        ownerId: campaigns.ownerId, status: campaigns.status, audienceMode: campaigns.audienceMode,
        dispatchCompletedAt: campaigns.dispatchCompletedAt,
      }).from(campaigns).where(and(
        eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId),
        ownerId ? eq(campaigns.ownerId, ownerId) : undefined,
      )).for('update');
      if (!campaign) throw new NotFoundException('Campaign not found');
      // Never reopen continuous enrollment or start a new audience dispatch.
      if (!campaign.dispatchCompletedAt || !(campaign.status === 'running' || campaign.status === 'paused' ||
          (campaign.status === 'completed' && campaign.audienceMode === 'snapshot'))) {
        throw new BadRequestException('This campaign cannot accept a resend.');
      }
      const result = await tx.execute<{ retried: number; failed: number }>(sql`
        WITH retried AS (
        UPDATE campaign_recipients r SET status = 'queued', smtp_retry_count = 0,
          scheduled_send_at = now(), next_attempt_at = NULL, wait_reason = NULL,
          error_message = NULL, message_id_header = NULL
        FROM leads l WHERE ${recipientId === null ? sql`true` : sql`r.id = ${recipientId}`} AND r.campaign_id = ${campaignId}
          AND r.status = ${targetStatus} AND (${targetReason}::text IS NULL OR r.error_message = ${targetReason})
          AND r.sent_at IS NULL AND r.delivered_at IS NULL
          AND r.provider_message_id IS NULL AND l.id = r.lead_id
          AND l.workspace_id = ${workspaceId} AND l.status = 'active'
          AND (${campaign.ownerId}::uuid IS NULL OR l.owner_id = ${campaign.ownerId})
          AND NOT EXISTS (SELECT 1 FROM mailbox_send_ledger m WHERE m.outbound_id = 'campaign-' || r.id)
          AND NOT EXISTS (SELECT 1 FROM suppression_entries s WHERE s.workspace_id = l.workspace_id
            AND lower(s.pattern) IN (lower(l.email), '@' || split_part(lower(l.email), '@', 2)))
          AND NOT EXISTS (SELECT 1 FROM campaign_recipients b WHERE b.lead_id = l.id AND b.status = 'bounced')
        RETURNING r.id)
        SELECT (SELECT count(*)::int FROM retried) AS retried, count(*)::int AS failed
        FROM campaign_recipients WHERE campaign_id = ${campaignId} AND status = ${targetStatus}
          AND (${targetReason}::text IS NULL OR error_message = ${targetReason})
      `);
      const { retried, failed } = result.rows[0];
      const paused = campaign.status === 'paused';
      if (!retried) {
        if (recipientId === null) return { retried, excluded: failed, paused };
        throw new BadRequestException('Only unsent failures for active, unsuppressed contacts can be retried.');
      }
      await tx.update(campaigns).set({
        status: paused ? 'paused' : 'running', completedAt: null, nextReconcileAt: null,
      }).where(eq(campaigns.id, campaignId));
      return recipientId === null ? { retried, excluded: failed - retried, paused } : { queued: true, paused };
    });
  }

  async opened(workspaceId:string, ownerId?:string, cursor?:string) {
    return (await this.infra.pool.query(`
      SELECT r.id,l.email,c.name AS campaign, max(t.created_at) AS opened
      FROM campaign_recipients r JOIN campaigns c ON c.id=r.campaign_id
      JOIN leads l ON l.id=r.lead_id AND l.workspace_id=c.workspace_id
      JOIN tracking_events t ON t.recipient_id=r.id AND t.campaign_id=c.id
      WHERE c.workspace_id=$1 AND ($2::uuid IS NULL OR (c.owner_id=$2 AND l.owner_id=$2))
        AND ($3::uuid IS NULL OR r.id>$3) AND l.status='active'
        AND t.event_type='open' AND t.classification='human'
        AND r.sent_at IS NOT NULL AND r.status IN ('sent','delivered','opened','clicked')
        AND NOT EXISTS (SELECT 1 FROM replies p WHERE p.workspace_id=c.workspace_id AND p.lead_id=l.id)
        AND NOT EXISTS (SELECT 1 FROM suppression_entries s WHERE s.workspace_id=c.workspace_id AND s.pattern IN (lower(l.email),'@'||split_part(lower(l.email),'@',2)))
      GROUP BY r.id,l.email,c.name ORDER BY r.id LIMIT 100
    `,[workspaceId,ownerId ?? null,cursor ?? null])).rows;
  }

  async findAll(workspaceId: string, ownerId?: string) {
    const rows = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .orderBy(desc(campaigns.createdAt));
    const results=[];
    for(let i=0;i<rows.length;i+=8){
      results.push(...await Promise.all(rows.slice(i,i+8).map(row=>this.findOne(workspaceId,row.id,ownerId))));
    }
    return results;
  }

  async findOne(workspaceId: string, campaignId: string, ownerId?: string) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');

    const effectiveStatusExpr = sql<string>`CASE
      WHEN EXISTS (
        SELECT 1 FROM suppression_entries se
        WHERE se.workspace_id = ${workspaceId}
          AND se.reason = 'unsubscribe'
          AND se.pattern IN (lower(${leads.email}), '@' || split_part(lower(${leads.email}), '@', 2))
      ) THEN 'unsubscribed'
      WHEN ${campaignRecipients.status} = 'unsubscribed' THEN 'sent'
      WHEN ${campaignRecipients.status} = 'bounced' OR ${leads.status} = 'bounced'
        THEN 'bounced'
      ELSE ${campaignRecipients.status}
    END`;

    const [[template], recipients] = await Promise.all([
      campaign.templateId === null ? [] : this.infra.db.select().from(templates).where(and(eq(templates.id, campaign.templateId), eq(templates.workspaceId, workspaceId), ownerId ? executiveGrant(workspaceId, ownerId, 'template', templates.id) : undefined)),
      this.infra.db
        .select({
          id: campaignRecipients.id,
          leadId: campaignRecipients.leadId,
          status: effectiveStatusExpr,
          errorMessage: campaignRecipients.errorMessage,
          scheduledSendAt: campaignRecipients.scheduledSendAt,
          nextAttemptAt: campaignRecipients.nextAttemptAt,
          waitReason: campaignRecipients.waitReason,
          sentAt: campaignRecipients.sentAt,
          deliveredAt: campaignRecipients.deliveredAt,
          honeypotTriggered: campaignRecipients.honeypotTriggered,
          senderEmail: senderAccounts.fromEmail,
          email: leads.email,
          firstName: leads.firstName,
          company: leads.company,
        })
        .from(campaignRecipients)
        .leftJoin(leads, and(eq(campaignRecipients.leadId, leads.id), eq(leads.workspaceId, workspaceId)))
        .leftJoin(senderAccounts, and(eq(campaignRecipients.senderId, senderAccounts.id), eq(senderAccounts.workspaceId, workspaceId)))
        .where(and(eq(campaignRecipients.campaignId, campaignId),
          ownerId ? and(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified')) : undefined))
        .orderBy(asc(campaignRecipients.id))
        .limit(50),
    ]);

    const metrics = await this.infra.pool.query(`SELECT
      count(DISTINCT te.recipient_id) FILTER (WHERE te.event_type='open' AND te.classification='human')::int AS opens,
      count(DISTINCT te.recipient_id) FILTER (WHERE te.event_type='click' AND te.classification='human')::int AS clicks,
      count(DISTINCT te.recipient_id) FILTER (
        WHERE te.event_type='unsubscribe'
          AND EXISTS (
            SELECT 1 FROM campaign_recipients cr
            JOIN leads l ON l.id = cr.lead_id
            JOIN suppression_entries se ON se.workspace_id = $1
              AND se.reason = 'unsubscribe'
              AND se.pattern IN (lower(l.email), '@' || split_part(lower(l.email), '@', 2))
            WHERE cr.id = te.recipient_id
          )
      )::int AS unsubscribes
      FROM tracking_events te WHERE te.campaign_id=$2`, [workspaceId, campaignId]);
    const { rows: [queueState] } = await this.infra.pool.query(`
      SELECT count(*) FILTER (WHERE status = 'queued')::integer AS pending,
        count(*) FILTER (WHERE status = 'skipped')::integer AS skipped,
        count(*) FILTER (WHERE status = 'skipped' AND error_message = 'Verification failed: smtp_unconfirmed')::integer AS unconfirmed,
        count(*) FILTER (WHERE status = 'failed')::integer AS failed,
        count(*) FILTER (WHERE status = 'needs_review')::integer AS review,
        count(*) FILTER (WHERE status = 'queued' AND wait_reason = 'mailbox_quota')::integer AS quota_waiting,
        count(*) FILTER (WHERE status = 'queued' AND wait_reason IN ('sender_unavailable', 'template_unavailable'))::integer AS blocked,
        min(next_attempt_at) FILTER (WHERE status = 'queued' AND wait_reason = 'mailbox_quota') AS next_send_at
      FROM campaign_recipients WHERE campaign_id = $1
    `, [campaignId]);
    const counts=await this.infra.pool.query(`SELECT recipient_id,
      count(*) FILTER (WHERE event_type='open' AND classification='human')::int AS "openCount",
      count(*) FILTER (WHERE event_type='click' AND classification='human')::int AS "clickCount",
      count(*) FILTER (WHERE classification<>'human')::int AS "filteredCount"
      FROM tracking_events WHERE workspace_id=$1 AND campaign_id=$2 AND recipient_id=ANY($3::uuid[])
      GROUP BY recipient_id`,[workspaceId,campaignId,recipients.map(r=>r.id)]);
    const byRecipient=new Map(counts.rows.map(r=>[r.recipient_id,r]));
    const enabledSenderCount=await this.activeSenders(campaign);
    const status = campaign.status === 'running' && !enabledSenderCount ? 'needs_attention' : campaign.status === 'running' && queueState.pending > 0
      ? queueState.blocked > 0 ? 'needs_attention'
        : queueState.quota_waiting > 0 ? 'waiting_for_quota' : campaign.status
      : campaign.status;
    return {
      ...campaign,
      status,
      enabledSenderCount,
      pendingCount: queueState.pending,
      skippedCount: queueState.skipped,
      unconfirmedCount: queueState.unconfirmed,
      failedCount: queueState.failed,
      reviewCount: queueState.review,
      nextSendAt: queueState.next_send_at,
      totalHumanOpenCount: campaign.humanOpenCount,
      totalHumanClickCount: campaign.humanClickCount,
      humanOpenCount: metrics.rows[0].opens,
      humanClickCount: metrics.rows[0].clicks,
      unsubscribeCount: metrics.rows[0].unsubscribes,
      template: template ?? null,
      recipients: recipients.map(recipient=>({...recipient,openCount:0,clickCount:0,filteredCount:0,...byRecipient.get(recipient.id)})),
    };
  }

  async listRecipients(
    workspaceId: string,
    campaignId: string,
    query: { cursor?: string; limit?: number; status?: string; search?: string; delivery?: string },
    ownerId?: string,
  ) {
    const [campaign] = await this.infra.db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');

    const limit = Math.max(1, Math.min(100, query.limit ?? 50));
    const effectiveStatusExpr = sql<string>`CASE
      WHEN EXISTS (
        SELECT 1 FROM suppression_entries se
        WHERE se.workspace_id = ${workspaceId}
          AND se.reason = 'unsubscribe'
          AND se.pattern IN (lower(${leads.email}), '@' || split_part(lower(${leads.email}), '@', 2))
      ) THEN 'unsubscribed'
      WHEN ${campaignRecipients.status} = 'unsubscribed' THEN 'sent'
      WHEN ${campaignRecipients.status} = 'bounced' OR ${leads.status} = 'bounced'
        THEN 'bounced'
      ELSE ${campaignRecipients.status}
    END`;

    const conditions = [
      eq(campaignRecipients.campaignId, campaignId),
      ownerId ? and(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified')) : undefined,
      query.cursor ? gt(campaignRecipients.id, query.cursor) : undefined,
    ];

    if (query.delivery) {
      conditions.push(eq(campaignRecipients.status, query.delivery));
    } else if (query.status && query.status !== 'all') {
      conditions.push(sql`(${effectiveStatusExpr}) = ${query.status}`);
    }

    if (query.search?.trim()) {
      const pattern = `%${query.search.trim().replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(sql`concat_ws(' ', ${leads.email}, ${leads.firstName}, ${leads.company}, ${senderAccounts.fromEmail}, ${campaignRecipients.errorMessage}, ${campaignRecipients.waitReason}) ILIKE ${pattern}`);
    }

    const rows = await this.infra.db
      .select({
        id: campaignRecipients.id,
        leadId: campaignRecipients.leadId,
        status: query.delivery ? campaignRecipients.status : effectiveStatusExpr,
        errorMessage: campaignRecipients.errorMessage,
        scheduledSendAt: campaignRecipients.scheduledSendAt,
        nextAttemptAt: campaignRecipients.nextAttemptAt,
        waitReason: campaignRecipients.waitReason,
        sentAt: campaignRecipients.sentAt,
        deliveredAt: campaignRecipients.deliveredAt,
        honeypotTriggered: campaignRecipients.honeypotTriggered,
        senderEmail: senderAccounts.fromEmail,
        email: leads.email,
        firstName: leads.firstName,
        company: leads.company,
      })
      .from(campaignRecipients)
      .leftJoin(leads, and(eq(campaignRecipients.leadId, leads.id), eq(leads.workspaceId, workspaceId)))
      .leftJoin(senderAccounts, and(eq(campaignRecipients.senderId, senderAccounts.id), eq(senderAccounts.workspaceId, workspaceId)))
      .where(and(...conditions))
      .orderBy(asc(campaignRecipients.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    const counts = items.length && !query.delivery
      ? await this.infra.pool.query(
          `SELECT recipient_id,
            count(*) FILTER (WHERE event_type='open' AND classification='human')::int AS "openCount",
            count(*) FILTER (WHERE event_type='click' AND classification='human')::int AS "clickCount",
            count(*) FILTER (WHERE classification<>'human')::int AS "filteredCount"
          FROM tracking_events WHERE workspace_id=$1 AND campaign_id=$2 AND recipient_id=ANY($3::uuid[])
          GROUP BY recipient_id`,
          [workspaceId, campaignId, items.map((r) => r.id)],
        )
      : { rows: [] };
    const byRecipient = new Map(counts.rows.map((r) => [r.recipient_id, r]));

    return {
      items: items.map((recipient) => ({
        ...recipient,
        openCount: 0,
        clickCount: 0,
        filteredCount: 0,
        ...byRecipient.get(recipient.id),
      })),
      nextCursor,
      hasMore,
    };
  }

  async verifyRecipients(
    workspaceId: string,
    campaignId: string,
    query: { cursor?: string; limit?: number },
    ownerId?: string,
  ) {
    const [campaign] = await this.infra.db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');

    const limit = Math.max(1, Math.min(50, query.limit ?? 25));
    const rows = await this.infra.db
      .select({
        id: campaignRecipients.id,
        leadId: campaignRecipients.leadId,
        email: leads.email,
      })
      .from(campaignRecipients)
      .innerJoin(leads, and(eq(leads.id, campaignRecipients.leadId), eq(leads.workspaceId, workspaceId)))
      .where(and(
        eq(campaignRecipients.campaignId, campaignId),
        eq(campaignRecipients.status, 'queued'),
        query.cursor ? gt(campaignRecipients.id, query.cursor) : undefined,
      ))
      .orderBy(asc(campaignRecipients.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    let valid = 0;
    let invalid = 0;
    const permanentReasons = new Set([
      'invalid_syntax',
      'disposable_domain',
      'missing_mx_record',
      'mailbox_not_found',
    ]);

    for (let i = 0; i < items.length; i += 10) {
      const slice = items.slice(i, i + 10);
      await Promise.all(
        slice.map(async (row) => {
          const address = normalizeEmailAddress(row.email);
          const cacheKey = `verify:v3:${process.env.MAILFORGE_VERIFICATION_MODE === 'mx' ? 'mx' : 'smtp'}:${address}`;
          let verdict: { safeToSend: boolean; reason: string | null } | null = null;
          try {
            const cached = await this.infra.redis.get(cacheKey);
            if (cached) verdict = JSON.parse(cached) as { safeToSend: boolean; reason: string | null };
          } catch {
            // Ignore Redis read failures
          }
          if (!verdict) {
            const report = await validateEmailPreSend(address, {
              checkMx: process.env.NODE_ENV !== 'test',
              verifySmtp: process.env.NODE_ENV !== 'test',
            });
            verdict = { safeToSend: report.safeToSend, reason: report.reason };
            try {
              await this.infra.redis.set(
                cacheKey,
                JSON.stringify(verdict),
                'EX',
                report.safeToSend ? 900 : 60,
              );
            } catch {
              // Ignore Redis write failures
            }
          }
          if (verdict.safeToSend) {
            valid += 1;
            return;
          }
          invalid += 1;
          const reason = verdict.reason ?? 'invalid_email';
          await this.infra.db.transaction(async (tx) => {
            await tx
              .update(campaignRecipients)
              .set({ status: 'skipped', errorMessage: `Verification failed: ${reason}` })
              .where(and(eq(campaignRecipients.id, row.id), eq(campaignRecipients.status, 'queued')));
            if (permanentReasons.has(reason)) {
              await tx
                .update(leads)
                .set({ status: 'bounced', updatedAt: new Date() })
                .where(and(eq(leads.id, row.leadId), eq(leads.workspaceId, workspaceId)));
              await tx
                .insert(suppressionEntries)
                .values({ workspaceId, pattern: address, reason: 'hard_bounce' })
                .onConflictDoNothing();
            }
          });
        }),
      );
    }

    return { checked: items.length, valid, invalid, nextCursor, hasMore };
  }

  async create(workspaceId: string, dto: CreateCampaignDto, ownerId?: string) {
    const manualAudience = dto.audienceMode === 'manual';
    if (!dto.targetAllLeads && dto.listIds.length === 0 && !manualAudience) {
      throw new BadRequestException('Select at least one list or enable targetAllLeads');
    }

    const listIds = [...new Set(dto.listIds)];
    const senderIds = [...new Set(dto.senderIds)];
    const [matchingTemplates, matchingLists, matchingSenders] = await Promise.all([
      !dto.templateId ? [] : this.infra.db.select({ id: templates.id }).from(templates)
        .where(and(eq(templates.workspaceId, workspaceId), eq(templates.id, dto.templateId), ownerId ? executiveGrant(workspaceId, ownerId, 'template', templates.id) : undefined)),
      this.infra.db.select({ id: lists.id }).from(lists)
        .where(and(eq(lists.workspaceId, workspaceId), inArray(lists.id, listIds), ownerId ? eq(lists.ownerId, ownerId) : undefined)),
      this.infra.db.select({ id: senderAccounts.id }).from(senderAccounts)
        .where(and(eq(senderAccounts.workspaceId, workspaceId), inArray(senderAccounts.id, senderIds), ownerId ? executiveGrant(workspaceId, ownerId, 'sender', senderAccounts.id) : undefined)),
    ]);
    if ((!dto.messages && !matchingTemplates.length) || matchingLists.length !== listIds.length ||
        matchingSenders.length !== senderIds.length) {
      throw new NotFoundException('Campaign resource not found');
    }

    return this.infra.db.transaction(async tx => {
    if (manualAudience && dto.messages) {
      const emails = [...new Set(dto.messages.map(message => message.email.toLowerCase()))];
      for (let i = 0; i < emails.length; i += 10) {
        await Promise.all(
          emails.slice(i, i + 10).map(async (email) => {
            const check = await validateEmailPreSend(email, {
              checkMx: process.env.NODE_ENV !== 'test',
              verifySmtp: process.env.NODE_ENV !== 'test',
            });
            if (!check.safeToSend) {
              throw new BadRequestException(`Recipient ${email} failed verification (${check.reason ?? 'invalid_email'}) and cannot be added.`);
            }
          }),
        );
      }
      await tx.insert(contactIdentities)
        .values(emails.map(canonicalEmail => ({ canonicalEmail })))
        .onConflictDoNothing({ target: contactIdentities.canonicalEmail });
      const identities = await tx.select({ id: contactIdentities.id, email: contactIdentities.canonicalEmail })
        .from(contactIdentities).where(inArray(contactIdentities.canonicalEmail, emails));
      const identityByEmail = new Map(identities.map(identity => [identity.email, identity.id]));
      const existing = await tx.select({ id: leads.id, email: leads.email, status: leads.status, ownerId: leads.ownerId, identityId: leads.identityId })
        .from(leads).where(and(eq(leads.workspaceId, workspaceId), eq(leads.pool, 'custom'), inArray(leads.identityId, identities.map(identity => identity.id))));
      const existingByEmail = new Map(existing.map(lead => [lead.email.toLowerCase(), lead]));
      for (const email of emails) {
        const lead = existingByEmail.get(email);
        if (lead && lead.status !== 'active') {
          throw new BadRequestException(`Recipient ${email} is not active and cannot be added to a campaign.`);
        }
        if (lead && lead.ownerId !== (ownerId ?? null)) {
          throw new BadRequestException(`Recipient ${email} belongs to a different contact workspace.`);
        }
      }
      const missing = emails.filter(email => !existingByEmail.has(email));
      if (missing.length) {
        await tx.insert(leads).values(missing.map(email => ({
          workspaceId,
          pool: 'custom',
          ownerId: ownerId ?? null,
          identityId: identityByEmail.get(email)!,
          email,
        }))).onConflictDoNothing();
      }
      const suppressed = await tx.select({ pattern: suppressionEntries.pattern }).from(suppressionEntries)
        .where(and(eq(suppressionEntries.workspaceId, workspaceId), inArray(suppressionEntries.pattern, [
          ...emails,
          ...new Set(emails.map(email => `@${email.split('@')[1]}`)),
        ])));
      if (suppressed.length) {
        throw new BadRequestException('One or more manual recipients are on the workspace suppression list. Remove them before saving this campaign.');
      }
    }
    const [created] = await tx
      .insert(campaigns)
      .values({
        workspaceId,
        ownerId,
        name: dto.name,
        templateId: dto.templateId,
        targetAllLeads: dto.targetAllLeads,
        audienceMode: dto.audienceMode,
        listIds,
        senderIds,
        trackOpens: dto.trackOpens,
        trackClicks: dto.trackClicks,
        enableHoneypot: dto.enableHoneypot,
        minDelaySeconds: dto.minDelaySeconds,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.scheduledAt ? 'scheduled' : 'draft',
      })
      .returning();
    if (dto.messages) {
      const inserted = await tx.execute(sql`
        INSERT INTO campaign_messages(campaign_id,email,subject,body,follow_body,follow_days,opened_only,remaining)
        SELECT ${created.id}, m.email, m.subject, m.body, m.follow, m.days, m.opened,m.remaining
        FROM jsonb_to_recordset(${JSON.stringify(dto.messages)}::jsonb) AS m(email text,subject text,body text,follow text,days integer,opened boolean,remaining jsonb)
        WHERE (SELECT count(*) FROM leads l WHERE l.workspace_id = ${workspaceId}
          AND l.pool = 'custom'
          AND (${ownerId ?? null}::uuid IS NULL OR l.owner_id = ${ownerId ?? null}::uuid)
          AND lower(l.email) = m.email AND l.status = 'active'
          AND (${dto.targetAllLeads} OR EXISTS (SELECT 1 FROM list_leads ll WHERE ll.lead_id=l.id
            AND ll.list_id = ANY(${'{' + listIds.join(',') + '}'}::uuid[])))) = 1
      `);
      if (inserted.rowCount !== dto.messages.length) throw new BadRequestException('Each recipient must be an active contact in the selected audience. Switch to manual recipients to add new addresses.');
    }
    return created;
    });
  }

  async updateSettings(
    workspaceId: string,
    campaignId: string,
    patch: {
      name?: string;
      minDelaySeconds?: number;
      trackOpens?: boolean;
      trackClicks?: boolean;
      enableHoneypot?: boolean;
      senderIds?: string[];
      templateId?: string;
    },
    ownerId?: string,
  ) {
    const [existing] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!existing) throw new NotFoundException('Campaign not found');

    const safePatch: Partial<typeof campaigns.$inferInsert> = {};
    if (patch.name?.trim()) safePatch.name = patch.name.trim();
    if (typeof patch.minDelaySeconds === 'number' && patch.minDelaySeconds >= 5) {
      safePatch.minDelaySeconds = Math.round(patch.minDelaySeconds);
    }
    if (typeof patch.trackOpens === 'boolean') safePatch.trackOpens = patch.trackOpens;
    if (typeof patch.trackClicks === 'boolean') safePatch.trackClicks = patch.trackClicks;
    if (typeof patch.enableHoneypot === 'boolean') safePatch.enableHoneypot = patch.enableHoneypot;

    if (Array.isArray(patch.senderIds)) {
      const uniqueSenders = [...new Set(patch.senderIds.filter((s) => typeof s === 'string' && s.trim()))];
      if (!uniqueSenders.length) throw new BadRequestException('Select at least one sender account');
      const matchingSenders = await this.infra.db
        .select({ id: senderAccounts.id })
        .from(senderAccounts)
        .where(
          and(
            eq(senderAccounts.workspaceId, workspaceId),
            inArray(senderAccounts.id, uniqueSenders),
            ownerId ? executiveGrant(workspaceId, ownerId, 'sender', senderAccounts.id) : undefined,
          ),
        );
      if (matchingSenders.length !== uniqueSenders.length) {
        throw new BadRequestException('One or more sender accounts are invalid or unavailable');
      }
      safePatch.senderIds = uniqueSenders;
    }

    if (patch.templateId && existing.templateId !== null) {
      const [tpl] = await this.infra.db
        .select({ id: templates.id })
        .from(templates)
        .where(
          and(
            eq(templates.workspaceId, workspaceId),
            eq(templates.id, patch.templateId),
            ownerId ? executiveGrant(workspaceId, ownerId, 'template', templates.id) : undefined,
          ),
        );
      if (!tpl) throw new BadRequestException('Selected template is invalid or unavailable');
      safePatch.templateId = tpl.id;
    }

    if (Object.keys(safePatch).length === 0) return existing;

    const [updated] = await this.infra.db
      .update(campaigns)
      .set(safePatch)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .returning();
    if (!updated) throw new NotFoundException('Campaign not found');
    return updated;
  }

  /**
   * Enrolls additional existing leads, new raw email addresses, or custom per-recipient messages
   * into an existing (draft, paused, or running) bulk or custom campaign.
   */
  async addRecipients(
    workspaceId: string,
    campaignId: string,
    payload: {
      leadIds?: string[];
      emails?: string[];
      messages?: Array<{
        email: string;
        subject: string;
        body: string;
        follow?: string;
        days?: number;
        opened?: boolean;
        remaining?: Array<{ body: string; days: number; opened: boolean }>;
      }>;
    },
    ownerId?: string,
  ) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status === 'completed' || campaign.status === 'cancelled') {
      throw new BadRequestException('Cannot add recipients to a finished campaign');
    }

    const senderPool = campaign.senderIds ?? [];
    if (senderPool.length === 0) {
      throw new BadRequestException('Campaign has no sender accounts configured');
    }

    const isCustom = campaign.templateId === null;
    const targetPool = isCustom ? 'custom' : 'bulk';
    const customMessages = (payload.messages ?? []).map((m) => ({
      ...m,
      email: normalizeEmailAddress(m.email),
    }));
    if (isCustom && customMessages.length === 0 && !payload.leadIds?.length && !payload.emails?.length) {
      throw new BadRequestException('Provide at least one recipient message');
    }

    const resolvedLeadIds = new Set<string>(payload.leadIds ?? []);
    if (campaign.ownerId && (payload.emails?.length || customMessages.length) && !ownerId) {
      ownerId = campaign.ownerId;
    }

    // Combine raw emails and custom message emails for verification & lead upsert
    const rawEmailList = [
      ...(payload.emails ?? []).map((e) => normalizeEmailAddress(e)),
      ...customMessages.map((m) => m.email),
    ].filter((e) => e.includes('@'));

    let rejected = 0;
    const rejectedDetails: Array<{ email: string; reason: string }> = [];
    const cleanEmails: string[] = [];
    const uniqueRaw = [...new Set(rawEmailList)];
    for (let i = 0; i < uniqueRaw.length; i += 10) {
      await Promise.all(
        uniqueRaw.slice(i, i + 10).map(async (email) => {
          const check = await validateEmailPreSend(email, {
            checkMx: process.env.NODE_ENV !== 'test',
            verifySmtp: process.env.NODE_ENV !== 'test',
          });
          if (check.safeToSend) cleanEmails.push(email);
          else {
            rejected += 1;
            if (rejectedDetails.length < 25) {
              rejectedDetails.push({ email, reason: check.reason ?? 'invalid_email' });
            }
          }
        }),
      );
    }
    const cleanEmailSet = new Set(cleanEmails);

    if (cleanEmails.length > 0) {
      await this.infra.db
        .insert(contactIdentities)
        .values(cleanEmails.map(canonicalEmail => ({ canonicalEmail })))
        .onConflictDoNothing({ target: contactIdentities.canonicalEmail });
      const identityRows = await this.infra.db
        .select({ id: contactIdentities.id, canonicalEmail: contactIdentities.canonicalEmail })
        .from(contactIdentities)
        .where(inArray(contactIdentities.canonicalEmail, cleanEmails));
      const identityMap = new Map(identityRows.map(r => [r.canonicalEmail, r.id]));

      const insertedLeads = await this.infra.db
        .insert(leads)
        .values(cleanEmails.map(email => ({
          workspaceId,
          pool: targetPool,
          email,
          identityId: identityMap.get(email)!,
          ownerId: ownerId ?? null,
          status: 'active',
        })))
        .onConflictDoNothing()
        .returning({ id: leads.id, ownerId: leads.ownerId });
      if (insertedLeads.length) {
        await this.infra.db.insert(contactEnrollmentEvents).values(insertedLeads.map(l => ({
          workspaceId,
          leadId: l.id,
          ownerId: l.ownerId,
          eventType: 'upsert',
        })));
      }
      const matched = await this.infra.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.workspaceId, workspaceId), eq(leads.pool, targetPool), inArray(leads.email, cleanEmails), ownerId ? eq(leads.ownerId, ownerId) : undefined));
      for (const row of matched) resolvedLeadIds.add(row.id);
    }

    if (isCustom && customMessages.length > 0) {
      const validMessages = customMessages.filter((m) => cleanEmailSet.has(m.email));
      if (validMessages.length > 0) {
        await this.infra.db.execute(sql`
          INSERT INTO campaign_messages(campaign_id, email, subject, body, follow_body, follow_days, opened_only, remaining)
          SELECT ${campaignId}, m.email, m.subject, m.body, m.follow, m.days, coalesce(m.opened, false), m.remaining
          FROM jsonb_to_recordset(${JSON.stringify(validMessages)}::jsonb) AS m(
            email text, subject text, body text, follow text, days integer, opened boolean, remaining jsonb
          )
          ON CONFLICT (campaign_id, email) DO UPDATE SET
            subject = EXCLUDED.subject,
            body = EXCLUDED.body,
            follow_body = EXCLUDED.follow_body,
            follow_days = EXCLUDED.follow_days,
            opened_only = EXCLUDED.opened_only,
            remaining = EXCLUDED.remaining
        `);
      }
    }

    if (resolvedLeadIds.size === 0 && rejected === 0) {
      throw new BadRequestException('Provide at least one valid leadId or email address');
    }

    // Filter out globally suppressed addresses
    const suppressedRows = await this.infra.db
      .select({ pattern: suppressionEntries.pattern })
      .from(suppressionEntries)
      .where(eq(suppressionEntries.workspaceId, workspaceId));
    const suppressedSet = new Set(suppressedRows.map((s) => s.pattern.toLowerCase()));

    const candidateLeads = resolvedLeadIds.size
      ? await this.infra.db
          .select({ id: leads.id, email: leads.email, status: leads.status })
          .from(leads)
          .where(
            and(
              eq(leads.workspaceId, workspaceId),
              eq(leads.pool, targetPool),
              inArray(leads.id, Array.from(resolvedLeadIds)),
              campaign.ownerId ? eq(leads.ownerId, campaign.ownerId) : undefined,
            ),
          )
      : [];

    let enrolled = 0;
    let skipped = rejected;
    const delayMsPerEmail = Math.max(5, campaign.minDelaySeconds) * 1000;

    for (const lead of candidateLeads) {
      const domain = `@${lead.email.split('@')[1] ?? ''}`;
      if (lead.status !== 'active' || suppressedSet.has(lead.email) || suppressedSet.has(domain)) {
        skipped += 1;
        continue;
      }

      const senderId = senderPool[enrolled % senderPool.length];
      const inserted = await this.infra.db
        .insert(campaignRecipients)
        .values({
          campaignId,
          leadId: lead.id,
          senderId,
          status: 'queued',
          scheduledSendAt: new Date(Date.now() + enrolled * delayMsPerEmail),
        })
        .onConflictDoNothing()
        .returning({ id: campaignRecipients.id });

      if (inserted.length === 0) {
        skipped += 1;
        continue;
      }

      // The reconciler owns delivery and observes campaign pacing.
      enrolled += 1;
    }

    if (enrolled) await this.infra.db.update(campaigns).set({
      totalRecipients: sql`(SELECT count(*) FROM campaign_recipients WHERE campaign_id = ${campaignId})`,
      nextReconcileAt: null,
    }).where(eq(campaigns.id, campaignId));
    return { campaignId, enrolled, skipped, rejected, rejectedDetails };
  }

  async updateMessages(
    workspaceId: string,
    campaignId: string,
    messages: Array<{
      email: string;
      subject: string;
      body: string;
      follow?: string;
      days?: number;
      opened?: boolean;
      remaining?: Array<{ body: string; days: number; opened: boolean }>;
    }>,
    ownerId?: string,
  ) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.templateId !== null) throw new BadRequestException('Only custom campaigns support per-recipient messages');
    if (!messages.length) return { updated: 0 };

    const normalized = messages.map((m) => ({ ...m, email: normalizeEmailAddress(m.email) }));
    await this.infra.db.execute(sql`
      INSERT INTO campaign_messages(campaign_id, email, subject, body, follow_body, follow_days, opened_only, remaining)
      SELECT ${campaignId}, m.email, m.subject, m.body, m.follow, m.days, coalesce(m.opened, false), m.remaining
      FROM jsonb_to_recordset(${JSON.stringify(normalized)}::jsonb) AS m(
        email text, subject text, body text, follow text, days integer, opened boolean, remaining jsonb
      )
      ON CONFLICT (campaign_id, email) DO UPDATE SET
        subject = EXCLUDED.subject,
        body = EXCLUDED.body,
        follow_body = EXCLUDED.follow_body,
        follow_days = EXCLUDED.follow_days,
        opened_only = EXCLUDED.opened_only,
        remaining = EXCLUDED.remaining
    `);
    return { updated: normalized.length };
  }

  async launch(workspaceId: string, campaignId: string, ownerId?: string) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined));
    if (!campaign) throw new NotFoundException('Campaign not found');

    if (!await this.activeSenders(campaign)) throw new BadRequestException('Enable an assigned sender before launching.');
    const [launched] = await this.infra.db
      .update(campaigns)
      .set({ status: 'running', startedAt: new Date(), dispatchCompletedAt: null })
      .where(and(eq(campaigns.id, campaignId), inArray(campaigns.status, ['draft','scheduled'])))
      .returning();

    if (!launched) throw new BadRequestException('Only draft or scheduled campaigns can be launched');
    const job = await this.infra.queues.campaignDispatch.add(
      'dispatch-campaign',
      { workspaceId, campaignId },
      { jobId: `dispatch-${campaignId}`, removeOnComplete: true, removeOnFail: true, attempts: 4 },
    );

    return { campaignId, status: 'running', dispatchJobId: job.id };
  }

  async complete(workspaceId: string, id: string, ownerId?: string) {
    return this.infra.db.transaction(async tx => {
      const [finished] = await tx.update(campaigns)
        .set({status: 'completed', completedAt: new Date(), nextReconcileAt: null})
        .where(and(eq(campaigns.id, id), eq(campaigns.workspaceId, workspaceId),
          ownerId ? eq(campaigns.ownerId, ownerId) : undefined,
          eq(campaigns.audienceMode, 'live'), sql`${campaigns.templateId} IS NOT NULL`,
          inArray(campaigns.status, ['running','paused'])))
        .returning({id: campaigns.id, status: campaigns.status});
      if (!finished) throw new NotFoundException('No open continuous campaign found');
      await tx.update(campaignRecipients).set({status:'skipped', errorMessage:'Campaign completed by user'})
        .where(and(eq(campaignRecipients.campaignId,id), eq(campaignRecipients.status,'queued')));
      return finished;
    });
  }

  async messages(workspaceId: string, id: string, ownerId: string | undefined, after: string) {
    const result = await this.infra.db.execute(sql`
      SELECT m.email, m.subject, m.body, m.follow_body AS follow, m.follow_days AS days,
        m.opened_only AS opened, m.remaining
      FROM campaign_messages m JOIN campaigns c ON c.id=m.campaign_id
      WHERE c.workspace_id=${workspaceId} AND c.id=${id} AND c.template_id IS NULL
        AND (${ownerId ?? null}::uuid IS NULL OR c.owner_id=${ownerId ?? null}::uuid)
        AND m.email > ${after}
      ORDER BY m.email LIMIT 101`);
    return {items:result.rows.slice(0,100), more:result.rows.length>100};
  }

  async setStatus(workspaceId: string, campaignId: string, status: 'paused' | 'running' | 'cancelled', ownerId?: string) {
    if(status==='running'){
      const [campaign]=await this.infra.db.select().from(campaigns).where(and(eq(campaigns.workspaceId,workspaceId),
        eq(campaigns.id,campaignId),ownerId?eq(campaigns.ownerId,ownerId):undefined));
      if(!campaign)throw new NotFoundException('Campaign not found');
      if(!await this.activeSenders(campaign))throw new BadRequestException('Enable an assigned sender before resuming.');
    }
    const [updated] = await this.infra.db
      .update(campaigns)
      .set({ status, nextReconcileAt: null })
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined,
        inArray(campaigns.status, status === 'running' ? ['paused'] : status === 'paused' ? ['running'] : ['draft','scheduled','paused','running'])))
      .returning();
    if (!updated) throw new NotFoundException('Campaign not found or transition unavailable');
    return updated;
  }

  async remove(workspaceId: string, campaignId: string, ownerId?: string) {
    const [deleted] = await this.infra.db
      .delete(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId), ownerId ? eq(campaigns.ownerId, ownerId) : undefined))
      .returning({ id: campaigns.id });
    if (!deleted) throw new NotFoundException('Campaign not found');
    return { ok: true };
  }
  async resources(member: WorkspaceMember) {
    const ownerId = member.role === 'executive' ? member.id : member.selectedExecutiveId;
    const [senders, choices] = await Promise.all([
      this.infra.db.select({ id: senderAccounts.id, label: senderAccounts.fromEmail }).from(senderAccounts)
        .where(and(eq(senderAccounts.workspaceId, member.workspaceId), eq(senderAccounts.isActive, true),
          ownerId ? executiveGrant(member.workspaceId, ownerId, 'sender', senderAccounts.id) : undefined)),
      this.infra.db.select({ id: templates.id, label: templates.name }).from(templates)
        .where(and(eq(templates.workspaceId, member.workspaceId),
          ownerId ? executiveGrant(member.workspaceId, ownerId, 'template', templates.id) : undefined)),
    ]);
    return { senders, templates: choices };
  }

  async grant(workspaceId: string, input: { memberId: string; kind: 'sender' | 'template'; resourceId: string; enabled: boolean }) {
    const { memberId, kind, resourceId, enabled } = input;
    const [member] = await this.infra.db.select({ id: users.id }).from(users).where(and(
      eq(users.id, memberId), eq(users.workspaceId, workspaceId), eq(users.role, 'executive'), isNull(users.disabledAt),
    ));
    const resource = kind === 'sender' ? senderAccounts : templates;
    const [record] = await this.infra.db.select({ id: resource.id }).from(resource)
      .where(and(eq(resource.id, resourceId), eq(resource.workspaceId, workspaceId)));
    if (!member || !record) throw new NotFoundException('Grant target not found');
    if (enabled) await this.infra.db.execute(sql`
      INSERT INTO executive_resource_grants (workspace_id, member_id, kind, resource_id)
      VALUES (${workspaceId}, ${memberId}, ${kind}, ${resourceId}) ON CONFLICT DO NOTHING`);
    else await this.infra.db.execute(sql`
      DELETE FROM executive_resource_grants WHERE workspace_id = ${workspaceId} AND member_id = ${memberId}
        AND kind = ${kind} AND resource_id = ${resourceId}`);
    return { enabled };
  }

}

function executiveOwner(member: WorkspaceMember) {
  return member.role === 'executive' ? member.id : member.selectedExecutiveId;
}

@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly service: CampaignsService) {}

  @Get()
  list(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.findAll(member.workspaceId, executiveOwner(member));
  }

  @Post('check-addresses')
  async checkAddresses(@Body() body:unknown) {
    const {emails}=parseWithZod(z.object({emails:z.array(z.string().trim().toLowerCase().max(320)).min(1).max(20)}),body);
    return Promise.all(emails.map(async email => {
      if (!z.string().email().max(254).safeParse(email).success || email.split('@')[0].length > 64) {
        return { email, valid: false, reason: 'invalid_syntax', result: 'Invalid email format' };
      }
      const report = await validateEmailPreSend(email, { checkMx: true, verifySmtp: true });
      if (report.safeToSend) {
        return { email, valid: true, reason: null, smtpVerified: report.smtpVerified,
          result: report.smtpVerified ? 'Mailbox accepted by mail server' : 'Mail domain confirmed · Individual mailbox unverified' };
      }
      if (report.reason === 'dns_pending') return { email, valid: false, reason: report.reason, result: 'Unverified: DNS lookup failed. Retry later.' };
      if (report.reason === 'smtp_unconfirmed') return { email, valid: false, reason: report.reason, result: 'Unverified: mail server did not confirm the mailbox. Retry later.' };
      if (report.reason === 'accept_all') return { email, valid: false, reason: report.reason, result: 'Unverified: server also accepts random addresses.' };
      if (report.reason === 'missing_mx_record') return { email, valid: false, reason: report.reason, result: 'Invalid: domain has no MX record' };
      if (report.reason === 'mailbox_not_found') return { email, valid: false, reason: report.reason, result: 'Invalid: mailbox not found' };
      if (report.reason === 'disposable_domain') return { email, valid: false, reason: report.reason, result: 'Invalid: disposable email' };
      if (report.reason === 'role_sink_address') return { email, valid: false, reason: report.reason, result: 'Invalid: role address' };
      return { email, valid: false, reason: report.reason ?? 'invalid_syntax', result: 'Invalid email format' };
    }));
  }

  @Post(':id/retry-failed')
  retryFailed(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string, @Body() body: unknown) {
    const target = parseWithZod(z.union([
      z.object({ recipientId: z.string().uuid() }).strict(),
      z.object({ allFailed: z.literal(true) }).strict(),
      z.object({ recoverUnconfirmed: z.literal(true) }).strict(),
    ]), body);
    return this.service.retryFailed(member.workspaceId, parseWithZod(z.string().uuid(), id),
      'recipientId' in target ? target.recipientId : null, executiveOwner(member), 'recoverUnconfirmed' in target);
  }

  @Post(':id/verify-recipients')
  verifyRecipients(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const dto = parseWithZod(
      z.object({
        cursor: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }).strict(),
      body ?? {},
    );
    return this.service.verifyRecipients(member.workspaceId, id, dto, executiveOwner(member));
  }

  @Get('opened-unanswered')
  opened(@WorkspaceMemberParam() member:WorkspaceMember,@Query('after') after?:string) {
    return this.service.opened(member.workspaceId,executiveOwner(member),after ? parseWithZod(z.string().uuid(),after) : undefined);
  }

  @Get('resources')
  resources(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.resources(member);
  }

  @Post('resources/grant')
  grant(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    return this.service.grant(member.workspaceId, parseWithZod(z.object({
      memberId: z.string().uuid(),
      resourceId: z.string().uuid(),
      kind: z.enum(['sender', 'template']),
      enabled: z.boolean(),
    }).strict(), body));
  }

  @Get(':id/recipients')
  recipients(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Query('delivery') delivery?: string,
    @Query('search') search?: string,
  ) {
    const parsedCursor = parseWithZod(z.string().uuid().optional(), cursor);
    const parsedLimit = limit ? Number(limit) : 50;
    return this.service.listRecipients(
      member.workspaceId,
      id,
      {
        cursor: parsedCursor,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : 50,
        status,
        delivery: parseWithZod(z.enum(['failed', 'needs_review', 'skipped', 'queued', 'bounced']).optional(), delivery),
        search,
      },
      executiveOwner(member),
    );
  }

  @Get(':id')
  detail(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.findOne(member.workspaceId, id, executiveOwner(member));
  }

  @Post()
  create(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    return this.service.create(member.workspaceId, parseWithZod(CreateCampaignSchema, body), executiveOwner(member));
  }

  @Patch(':id')
  update(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      minDelaySeconds?: number;
      trackOpens?: boolean;
      trackClicks?: boolean;
      enableHoneypot?: boolean;
      senderIds?: string[];
      templateId?: string;
    },
  ) {
    return this.service.updateSettings(member.workspaceId, id, body, executiveOwner(member));
  }

  @Post(':id/recipients')
  addRecipients(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body()
    body: {
      leadIds?: string[];
      emails?: string[];
      messages?: Array<{
        email: string;
        subject: string;
        body: string;
        follow?: string;
        days?: number;
        opened?: boolean;
        remaining?: Array<{ body: string; days: number; opened: boolean }>;
      }>;
    },
  ) {
    return this.service.addRecipients(member.workspaceId, id, body, executiveOwner(member));
  }

  @Patch(':id/messages')
  updateMessages(
    @WorkspaceMemberParam() member: WorkspaceMember,
    @Param('id') id: string,
    @Body()
    body: {
      messages: Array<{
        email: string;
        subject: string;
        body: string;
        follow?: string;
        days?: number;
        opened?: boolean;
        remaining?: Array<{ body: string; days: number; opened: boolean }>;
      }>;
    },
  ) {
    return this.service.updateMessages(member.workspaceId, id, body.messages ?? [], executiveOwner(member));
  }

  @Post(':id/launch')
  launch(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.launch(member.workspaceId, id, executiveOwner(member));
  }

  @Post(':id/pause')
  pause(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.setStatus(member.workspaceId, id, 'paused', executiveOwner(member));
  }

  @Post(':id/resume')
  resume(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.setStatus(member.workspaceId, id, 'running', executiveOwner(member));
  }

  @Get(':id/messages')
  messages(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string, @Query('after') after = '') {
    return this.service.messages(member.workspaceId, id, executiveOwner(member), after);
  }

  @Post(':id/complete')
  complete(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.complete(member.workspaceId, id, executiveOwner(member));
  }

  @Post(':id/cancel')
  cancel(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.setStatus(member.workspaceId, id, 'cancelled', executiveOwner(member));
  }

  @Delete(':id')
  remove(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.remove(member.workspaceId, id, executiveOwner(member));
  }
}

@Module({
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
