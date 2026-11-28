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
import { campaigns, replies, senderAccounts, trackingEvents } from '@mailforge/db';
import { createEmailProvider } from '@mailforge/providers';
import { decryptSecret, type ProviderType } from '@mailforge/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { WorkspaceId } from '../common/request.utils';

@Injectable()
export class UniboxAnalyticsService {
  private readonly encryptionKey =
    process.env.CREDENTIALS_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  constructor(private readonly infra: InfraService) {}

  listReplies(
    workspaceId: string,
    filters: {
      campaignId?: string;
      templateId?: string;
      senderId?: string;
      category?: string;
      unreadOnly?: boolean;
    },
  ) {
    const conditions = [eq(replies.workspaceId, workspaceId)];
    if (filters.campaignId) conditions.push(eq(replies.campaignId, filters.campaignId));
    if (filters.templateId) conditions.push(eq(replies.templateId, filters.templateId));
    if (filters.senderId) conditions.push(eq(replies.senderId, filters.senderId));
    if (filters.category) conditions.push(eq(replies.category, filters.category));
    if (filters.unreadOnly) conditions.push(eq(replies.isRead, false));

    return this.infra.db
      .select()
      .from(replies)
      .where(and(...conditions))
      .orderBy(desc(replies.receivedAt))
      .limit(100);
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
   * Sends a threaded reply directly from the original campaign sender account
   * preserving RFC 5322 In-Reply-To / References headers.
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

    return { ok: true, providerMessageId: sent.providerMessageId, sentAt: sent.acceptedAt };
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
  ) {
    return this.service.listReplies(wsId, {
      campaignId,
      templateId,
      senderId,
      category,
      unreadOnly: unreadOnly === 'true',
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
