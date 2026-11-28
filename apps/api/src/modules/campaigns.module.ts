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
import { campaignRecipients, campaigns, leads, senderAccounts, suppressionEntries, templates } from '@mailforge/db';
import { CreateCampaignSchema, type CreateCampaignDto } from '@mailforge/shared';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId } from '../common/request.utils';

@Injectable()
export class CampaignsService {
  constructor(private readonly infra: InfraService) {}

  async findAll(workspaceId: string) {
    const rows = await this.infra.db
      .select()
      .from(campaigns)
      .where(eq(campaigns.workspaceId, workspaceId))
      .orderBy(desc(campaigns.createdAt));
    return Promise.all(rows.map(row => this.findOne(workspaceId, row.id)));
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
          senderEmail: senderAccounts.fromEmail,
          email: leads.email,
          firstName: leads.firstName,
          company: leads.company,
        })
        .from(campaignRecipients)
        .leftJoin(leads, eq(campaignRecipients.leadId, leads.id))
        .leftJoin(senderAccounts, eq(campaignRecipients.senderId, senderAccounts.id))
        .where(eq(campaignRecipients.campaignId, campaignId))
        .limit(100),
    ]);

    const metrics = await this.infra.pool.query(`SELECT count(DISTINCT recipient_id) FILTER (WHERE event_type='open' AND classification='human')::int AS opens, count(DISTINCT recipient_id) FILTER (WHERE event_type='click' AND classification='human')::int AS clicks FROM tracking_events WHERE campaign_id=$1`, [campaignId]);
    return {
      ...campaign,
      totalHumanOpenCount: campaign.humanOpenCount,
      totalHumanClickCount: campaign.humanClickCount,
      humanOpenCount: metrics.rows[0].opens,
      humanClickCount: metrics.rows[0].clicks,
      template: template ?? null,
      recipients: await Promise.all(recipients.map(async recipient => {
        const result = await this.infra.pool.query(`SELECT count(*) FILTER (WHERE event_type='open' AND classification='human')::int AS "openCount", count(*) FILTER (WHERE event_type='click' AND classification='human')::int AS "clickCount", count(*) FILTER (WHERE classification <> 'human')::int AS "filteredCount" FROM tracking_events WHERE recipient_id=$1`, [recipient.id]);
        return {...recipient, ...result.rows[0]};
      })),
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

  async updateSettings(
    workspaceId: string,
    campaignId: string,
    patch: {
      name?: string;
      minDelaySeconds?: number;
      trackOpens?: boolean;
      trackClicks?: boolean;
      enableHoneypot?: boolean;
    },
  ) {
    const safePatch: Partial<typeof campaigns.$inferInsert> = {};
    if (patch.name?.trim()) safePatch.name = patch.name.trim();
    if (typeof patch.minDelaySeconds === 'number' && patch.minDelaySeconds >= 5) {
      safePatch.minDelaySeconds = Math.round(patch.minDelaySeconds);
    }
    if (typeof patch.trackOpens === 'boolean') safePatch.trackOpens = patch.trackOpens;
    if (typeof patch.trackClicks === 'boolean') safePatch.trackClicks = patch.trackClicks;
    if (typeof patch.enableHoneypot === 'boolean') safePatch.enableHoneypot = patch.enableHoneypot;

    const [updated] = await this.infra.db
      .update(campaigns)
      .set(safePatch)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)))
      .returning();
    if (!updated) throw new NotFoundException('Campaign not found');
    return updated;
  }

  /**
   * Enrolls additional existing leads or new raw email addresses into an existing
   * (including currently running) campaign and immediately queues email-send jobs
   * spaced by the campaign's `minDelaySeconds`.
   */
  async addRecipients(
    workspaceId: string,
    campaignId: string,
    payload: { leadIds?: string[]; emails?: string[] },
  ) {
    const [campaign] = await this.infra.db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)));
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.status === 'cancelled') {
      throw new BadRequestException('Cannot add recipients to a cancelled campaign');
    }

    const senderPool = campaign.senderIds ?? [];
    if (senderPool.length === 0) {
      throw new BadRequestException('Campaign has no sender accounts configured');
    }

    const resolvedLeadIds = new Set<string>(payload.leadIds ?? []);

    // Upsert raw emails into leads table if provided
    const cleanEmails = (payload.emails ?? [])
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes('@'));

    if (cleanEmails.length > 0) {
      for (const email of cleanEmails) {
        await this.infra.db
          .insert(leads)
          .values({ workspaceId, email, status: 'active' })
          .onConflictDoNothing();
      }
      const matched = await this.infra.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.workspaceId, workspaceId), inArray(leads.email, cleanEmails)));
      for (const row of matched) resolvedLeadIds.add(row.id);
    }

    if (resolvedLeadIds.size === 0) {
      throw new BadRequestException('Provide at least one valid leadId or email address');
    }

    // Filter out globally suppressed addresses
    const suppressedRows = await this.infra.db
      .select({ pattern: suppressionEntries.pattern })
      .from(suppressionEntries)
      .where(eq(suppressionEntries.workspaceId, workspaceId));
    const suppressedSet = new Set(suppressedRows.map((s) => s.pattern.toLowerCase()));

    const candidateLeads = await this.infra.db
      .select({ id: leads.id, senderEmail: senderAccounts.fromEmail,
          email: leads.email, status: leads.status })
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, workspaceId),
          inArray(leads.id, Array.from(resolvedLeadIds)),
        ),
      );

    let enrolled = 0;
    let skipped = 0;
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
        })
        .onConflictDoNothing()
        .returning({ id: campaignRecipients.id });

      if (inserted.length === 0) {
        skipped += 1;
        continue;
      }

      if (campaign.status === 'running') {
        await this.infra.queues.emailSend.add(
          'send-email',
          { workspaceId, campaignId, recipientId: inserted[0].id },
          {
            jobId: `send-${campaignId}-${lead.id}`,
            delay: enrolled * delayMsPerEmail,
            priority: 10,
            attempts: 3,
            backoff: { type: 'exponential', delay: 15_000 },
          },
        );
      }
      enrolled += 1;
    }

    return { campaignId, enrolled, skipped };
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
      { jobId: `dispatch-${campaignId}`, removeOnComplete: 50 },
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

  async remove(workspaceId: string, campaignId: string) {
    const [deleted] = await this.infra.db
      .delete(campaigns)
      .where(and(eq(campaigns.workspaceId, workspaceId), eq(campaigns.id, campaignId)))
      .returning({ id: campaigns.id });
    if (!deleted) throw new NotFoundException('Campaign not found');
    return { ok: true };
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

  @Patch(':id')
  update(
    @WorkspaceId() wsId: string,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      minDelaySeconds?: number;
      trackOpens?: boolean;
      trackClicks?: boolean;
      enableHoneypot?: boolean;
    },
  ) {
    return this.service.updateSettings(wsId, id, body);
  }

  @Post(':id/recipients')
  addRecipients(
    @WorkspaceId() wsId: string,
    @Param('id') id: string,
    @Body() body: { leadIds?: string[]; emails?: string[] },
  ) {
    return this.service.addRecipients(wsId, id, body);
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

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.remove(wsId, id);
  }
}

@Module({
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
