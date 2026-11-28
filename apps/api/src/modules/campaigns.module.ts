import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { campaignRecipients, campaigns, leads, templates } from '@mailforge/db';
import { CreateCampaignSchema, type CreateCampaignDto } from '@mailforge/shared';
import { and, desc, eq } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId } from '../common/request.utils';

@Injectable()
export class CampaignsService {
  constructor(private readonly infra: InfraService) {}

  findAll(workspaceId: string) {
    return this.infra.db
      .select()
      .from(campaigns)
      .where(eq(campaigns.workspaceId, workspaceId))
      .orderBy(desc(campaigns.createdAt));
  }

  async findOne(workspaceId: string, campaignId: string) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)));
    if (!campaign) throw new NotFoundException('Campaign not found');

    const [[template], recipients] = await Promise.all([
      this.infra.db.select().from(templates).where(eq(templates.id, campaign.templateId)),
      this.infra.db
        .select({
          id: campaignRecipients.id,
          leadId: campaignRecipients.leadId,
          status: campaignRecipients.status,
          sentAt: campaignRecipients.sentAt,
          deliveredAt: campaignRecipients.deliveredAt,
          honeypotTriggered: campaignRecipients.honeypotTriggered,
          email: leads.email,
          firstName: leads.firstName,
          company: leads.company,
        })
        .from(campaignRecipients)
        .leftJoin(leads, eq(campaignRecipients.leadId, leads.id))
        .where(eq(campaignRecipients.campaignId, campaignId))
        .limit(100),
    ]);

    return {
      ...campaign,
      template: template ?? null,
      recipients,
    };
  }

  async create(workspaceId: string, dto: CreateCampaignDto) {
    if (!dto.targetAllLeads && dto.listIds.length === 0) {
      throw new BadRequestException('Select at least one list or enable targetAllLeads');
    }

    const [created] = await this.infra.db
      .insert(campaigns)
      .values({
        workspaceId,
        name: dto.name,
        templateId: dto.templateId,
        targetAllLeads: dto.targetAllLeads,
        listIds: dto.listIds,
        senderIds: dto.senderIds,
        trackOpens: dto.trackOpens,
        trackClicks: dto.trackClicks,
        enableHoneypot: dto.enableHoneypot,
        minDelaySeconds: dto.minDelaySeconds,
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
        status: dto.scheduledAt ? 'scheduled' : 'draft',
      })
      .returning();
    return created;
  }

  async launch(workspaceId: string, campaignId: string) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)));
    if (!campaign) throw new NotFoundException('Campaign not found');

    await this.infra.db
      .update(campaigns)
      .set({ status: 'running', startedAt: new Date() })
      .where(eq(campaigns.id, campaignId));

    const job = await this.infra.queues.campaignDispatch.add(
      'dispatch-campaign',
      { workspaceId, campaignId },
      { jobId: `dispatch:${campaignId}`, removeOnComplete: 50 },
    );

    return { campaignId, status: 'running', dispatchJobId: job.id };
  }

  async setStatus(workspaceId: string, campaignId: string, status: 'paused' | 'running' | 'cancelled') {
    const [updated] = await this.infra.db
      .update(campaigns)
      .set({ status })
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)))
      .returning();
    if (!updated) throw new NotFoundException('Campaign not found');
    return updated;
  }
}

@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly service: CampaignsService) {}

  @Get()
  list(@WorkspaceId() wsId: string) {
    return this.service.findAll(wsId);
  }

  @Get(':id')
  detail(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.findOne(wsId, id);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.create(wsId, parseWithZod(CreateCampaignSchema, body));
  }

  @Post(':id/launch')
  launch(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.launch(wsId, id);
  }

  @Post(':id/pause')
  pause(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.setStatus(wsId, id, 'paused');
  }

  @Post(':id/resume')
  resume(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.setStatus(wsId, id, 'running');
  }

  @Post(':id/cancel')
  cancel(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.setStatus(wsId, id, 'cancelled');
  }
}

@Module({
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
