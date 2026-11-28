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
  Query,
} from '@nestjs/common';
import {
  campaigns,
  replies,
  senderAccounts,
  templates,
  trackingEvents,
  warmupPlans,
} from '@mailforge/db';
import { createEmailProvider } from '@mailforge/providers';
import {
  decryptSecret,
  resolveWarmupDailyCap,
  type ProviderType,
} from '@mailforge/shared';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { WorkspaceId } from '../common/request.utils';

@Injectable()
export class UniboxAnalyticsService {
  private readonly encryptionKey =
    process.env.CREDENTIALS_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  constructor(private readonly infra: InfraService) {}

  async listReplies(
    workspaceId: string,
    filters: {
      campaignId?: string;
      templateId?: string;
      senderId?: string;
      category?: string;
      unreadOnly?: boolean;
      search?: string;
    },
  ) {
    const conditions = [eq(replies.workspaceId, workspaceId)];
    if (filters.campaignId) conditions.push(eq(replies.campaignId, filters.campaignId));
    if (filters.templateId) conditions.push(eq(replies.templateId, filters.templateId));
    if (filters.senderId) conditions.push(eq(replies.senderId, filters.senderId));
    if (filters.category) conditions.push(eq(replies.category, filters.category));
    if (filters.unreadOnly) conditions.push(eq(replies.isRead, false));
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
      .select()
      .from(replies)
      .where(and(...conditions))
      .orderBy(desc(replies.receivedAt))
      .limit(100);
    const senders = await this.infra.db.select().from(senderAccounts).where(eq(senderAccounts.workspaceId, workspaceId));
    return rows.map(row => ({...row, leadName: row.fromEmail, company: '', campaignName: '', templateName: '', senderEmail: senders.find(s => s.id === row.senderId)?.fromEmail ?? '', snippet: row.bodyText?.slice(0, 160) ?? '', messages: [{id: row.id, direction: 'inbound', sender: row.fromEmail, body: row.bodyText ?? '', sentAt: row.receivedAt}]}));
  }

  async updateReply(workspaceId: string, id: string, patch: { isRead?: boolean; category?: string }) {
    const [updated] = await this.infra.db
      .update(replies)
      .set(patch)
      .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, id)))
      .returning();
    if (!updated) throw new NotFoundException('Reply not found');
    return updated;
  }

  /**
   * Sends a threaded reply strictly from the original campaign sender account
   * (preserving RFC 5322 In-Reply-To / References headers).
   *
   * If that sender's daily quota is already exhausted, queues a Priority #1
   * `priority-reply` BullMQ job for the next day (00:05 UTC) so replies always
   * dispatch BEFORE regular campaign emails consume the new daily quota.
   */
  async respondToReply(workspaceId: string, replyId: string, bodyHtml: string) {
    if (!bodyHtml?.trim()) throw new BadRequestException('Reply message cannot be empty');

    const [reply] = await this.infra.db
      .select()
      .from(replies)
      .where(and(eq(replies.workspaceId, workspaceId), eq(replies.id, replyId)));
    if (!reply) throw new NotFoundException('Reply not found');
    if (!reply.senderId) throw new BadRequestException('No sender account linked to this thread');

    const [sender] = await this.infra.db
      .select()
      .from(senderAccounts)
      .where(eq(senderAccounts.id, reply.senderId));
    if (!sender) throw new NotFoundException('Sender account not found');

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

    const today = new Date().toISOString().slice(0, 10);
    const quotaKey = `sender:${sender.id}:sent:${today}`;
    const currentSent = Number((await this.infra.redis.get(quotaKey)) ?? 0);

    // If daily quota reached, schedule for next day with highest BullMQ priority (priority: 1)
    if (currentSent >= effectiveCap) {
      const tomorrow = new Date();
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      tomorrow.setUTCHours(0, 5, 0, 0);
      const delayMs = Math.max(60_000, tomorrow.getTime() - Date.now());

      const job = await this.infra.queues.emailSend.add(
        'priority-reply',
        {
          workspaceId,
          replyId,
          senderId: sender.id,
          toEmail: reply.fromEmail,
          subject: reply.subject.toLowerCase().startsWith('re:')
            ? reply.subject
            : `Re: ${reply.subject}`,
          bodyHtml,
          inReplyTo: reply.inReplyTo ?? undefined,
        },
        {
          priority: 1,
          delay: delayMs,
          jobId: `priority-reply:${replyId}:${tomorrow.toISOString().slice(0, 10)}`,
          attempts: 4,
          backoff: { type: 'exponential', delay: 30_000 },
        },
      );

      await this.infra.db
        .update(replies)
        .set({ isRead: true })
        .where(eq(replies.id, replyId));

      return {
        ok: true,
        scheduled: true,
        priority: 1,
        scheduledFor: tomorrow.toISOString(),
        senderEmail: sender.fromEmail,
        jobId: job.id,
      };
    }

    // Reserve daily quota slot atomically and send immediately via original sender
    const nextCount = await this.infra.redis.incr(quotaKey);
    if (nextCount === 1) await this.infra.redis.expire(quotaKey, 172_800);

    const rawCreds = JSON.parse(
      decryptSecret(sender.encryptedCredentials, this.encryptionKey),
    ) as Record<string, unknown>;
    const adapter = createEmailProvider(sender.provider as ProviderType, rawCreds);

    const domain = sender.fromEmail.split('@')[1] ?? 'mailforge.local';
    const messageIdHeader = `<mf-reply-${randomUUID().slice(0, 12)}@${domain}>`;
    const subject = reply.subject.toLowerCase().startsWith('re:')
      ? reply.subject
      : `Re: ${reply.subject}`;

    const sent = await adapter.send({
      fromName: sender.fromName,
      fromEmail: sender.fromEmail,
      toEmail: reply.fromEmail,
      subject,
      html: bodyHtml,
      messageIdHeader,
      inReplyTo: reply.inReplyTo ?? undefined,
      references: reply.inReplyTo ? [reply.inReplyTo] : undefined,
    });

    await this.infra.db
      .update(replies)
      .set({ isRead: true })
      .where(eq(replies.id, replyId));

    return {
      ok: true,
      scheduled: false,
      senderEmail: sender.fromEmail,
      providerMessageId: sent.providerMessageId,
      sentAt: sent.acceptedAt,
    };
  }

  async getOverviewKpis(workspaceId: string) {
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
      .where(eq(campaigns.workspaceId, workspaceId));

    const sent = agg?.totalSent ?? 0;
    return {
      ...agg,
      verifiedOpenRate: sent ? Number(((agg.humanOpens / sent) * 100).toFixed(2)) : 0,
      verifiedClickRate: sent ? Number(((agg.humanClicks / sent) * 100).toFixed(2)) : 0,
      replyRate: sent ? Number(((agg.replies / sent) * 100).toFixed(2)) : 0,
      bounceRate: sent ? Number(((agg.bounces / sent) * 100).toFixed(2)) : 0,
      filteredBotEvents: (agg?.botOpens ?? 0) + (agg?.botClicks ?? 0),
    };
  }

  async getCampaignBreakdown(workspaceId: string) {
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
      .where(eq(campaigns.workspaceId, workspaceId))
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

  async getTemplateBreakdown(workspaceId: string) {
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
      .leftJoin(campaigns, eq(campaigns.templateId, templates.id))
      .where(eq(templates.workspaceId, workspaceId))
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

  async getBotBreakdown(workspaceId: string) {
    return this.infra.db
      .select({
        classification: trackingEvents.classification,
        botReason: trackingEvents.botReason,
        count: sql<number>`count(*)::int`,
      })
      .from(trackingEvents)
      .where(eq(trackingEvents.workspaceId, workspaceId))
      .groupBy(trackingEvents.classification, trackingEvents.botReason);
  }
}

@Controller('unibox')
export class UniboxController {
  constructor(private readonly service: UniboxAnalyticsService) {}

  @Get('replies')
  listReplies(
    @WorkspaceId() wsId: string,
    @Query('campaignId') campaignId?: string,
    @Query('templateId') templateId?: string,
    @Query('senderId') senderId?: string,
    @Query('category') category?: string,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('search') search?: string,
  ) {
    return this.service.listReplies(wsId, {
      campaignId,
      templateId,
      senderId,
      category,
      unreadOnly: unreadOnly === 'true',
      search,
    });
  }

  @Patch('replies/:id')
  updateReply(
    @WorkspaceId() wsId: string,
    @Param('id') id: string,
    @Body() body: { isRead?: boolean; category?: string },
  ) {
    return this.service.updateReply(wsId, id, body);
  }

  @Post('replies/:id/respond')
  respond(
    @WorkspaceId() wsId: string,
    @Param('id') id: string,
    @Body() body: { bodyHtml: string },
  ) {
    return this.service.respondToReply(wsId, id, body.bodyHtml);
  }
}

@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: UniboxAnalyticsService) {}

  @Get('overview')
  overview(@WorkspaceId() wsId: string) {
    return this.service.getOverviewKpis(wsId);
  }

  @Get('by-campaign')
  byCampaign(@WorkspaceId() wsId: string) {
    return this.service.getCampaignBreakdown(wsId);
  }

  @Get('by-template')
  byTemplate(@WorkspaceId() wsId: string) {
    return this.service.getTemplateBreakdown(wsId);
  }

  @Get('bot-breakdown')
  botBreakdown(@WorkspaceId() wsId: string) {
    return this.service.getBotBreakdown(wsId);
  }
}

@Module({
  controllers: [UniboxController, AnalyticsController],
  providers: [UniboxAnalyticsService],
  exports: [UniboxAnalyticsService],
})
export class UniboxAnalyticsModule {}
