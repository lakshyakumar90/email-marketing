import { Body, Controller, Injectable, Logger, Module, Post } from '@nestjs/common';
import { campaignRecipients, campaigns, leads, trackingEvents } from '@mailforge/db';
import { eq, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';

interface SesSnsEnvelope {
  Type?: string;
  SubscribeURL?: string;
  Message?: string;
}

interface SesEventPayload {
  eventType?: 'Delivery' | 'Bounce' | 'Complaint' | 'Send';
  mail?: { messageId?: string; destination?: string[] };
  bounce?: { bounceType?: string };
}

@Injectable()
export class SesWebhooksService {
  private readonly logger = new Logger(SesWebhooksService.name);

  constructor(private readonly infra: InfraService) {}

  async handleSnsNotification(envelope: SesSnsEnvelope) {
    if (envelope.Type === 'SubscriptionConfirmation' && envelope.SubscribeURL) {
      this.logger.log(`Confirming AWS SNS subscription: ${envelope.SubscribeURL}`);
      await fetch(envelope.SubscribeURL);
      return { confirmed: true };
    }

    if (!envelope.Message) return { ignored: true };
    const payload = JSON.parse(envelope.Message) as SesEventPayload;
    const providerMessageId = payload.mail?.messageId;
    if (!providerMessageId) return { ignored: true };

    const [recipient] = await this.infra.db
      .select()
      .from(campaignRecipients)
      .where(eq(campaignRecipients.providerMessageId, providerMessageId));
    if (!recipient) return { matched: false };

    const [campaign] = await this.infra.db
      .select({ workspaceId: campaigns.workspaceId })
      .from(campaigns)
      .where(eq(campaigns.id, recipient.campaignId));
    if (!campaign) return { matched: false };

    if (payload.eventType === 'Delivery') {
      await this.infra.db
        .update(campaignRecipients)
        .set({ status: 'delivered', deliveredAt: new Date() })
        .where(eq(campaignRecipients.id, recipient.id));
    } else if (payload.eventType === 'Bounce') {
      await this.infra.db
        .update(campaignRecipients)
        .set({ status: 'bounced' })
        .where(eq(campaignRecipients.id, recipient.id));
      await this.infra.db
        .update(campaigns)
        .set({ bounceCount: sql`${campaigns.bounceCount} + 1` })
        .where(eq(campaigns.id, recipient.campaignId));

      // Permanently suppress hard bounces to protect sender reputation
      if (payload.bounce?.bounceType === 'Permanent') {
        await this.infra.db
          .update(leads)
          .set({ status: 'bounced', updatedAt: new Date() })
          .where(eq(leads.id, recipient.leadId));
      }
    } else if (payload.eventType === 'Complaint') {
      await this.infra.db
        .update(leads)
        .set({ status: 'complained', updatedAt: new Date() })
        .where(eq(leads.id, recipient.leadId));
    }

    await this.infra.db.insert(trackingEvents).values({
      workspaceId: campaign.workspaceId,
      campaignId: recipient.campaignId,
      recipientId: recipient.id,
      eventType: (payload.eventType ?? 'delivery').toLowerCase(),
      classification: 'human',
    });

    return { processed: payload.eventType };
  }
}

@Controller('webhooks/ses')
export class SesWebhooksController {
  constructor(private readonly service: SesWebhooksService) {}

  @Post('sns')
  receiveSns(@Body() body: SesSnsEnvelope) {
    return this.service.handleSnsNotification(body);
  }
}

@Module({
  controllers: [SesWebhooksController],
  providers: [SesWebhooksService],
})
export class WebhooksModule {}
