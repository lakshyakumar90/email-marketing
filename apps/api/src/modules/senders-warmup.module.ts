import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post } from '@nestjs/common';
import { senderAccounts, warmupPlans } from '@mailforge/db';
import { checkDomainDeliverabilityDns, createEmailProvider } from '@mailforge/providers';
import {
  CreateWarmupPlanSchema,
  decryptSecret,
  encryptSecret,
  generateWarmupPreview,
  ProviderTypeSchema,
  resolveWarmupDailyCap,
  type CreateWarmupPlanDto,
  type ProviderType,
} from '@mailforge/shared';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId } from '../common/request.utils';

const CreateSenderSchema = z.object({
  provider: ProviderTypeSchema,
  fromName: z.string().min(1).max(160),
  fromEmail: z.string().email(),
  replyToEmail: z.string().email().optional().nullable(),
  trackingDomain: z.string().max(200).optional().nullable(),
  dailyLimit: z.number().int().min(1).max(100000).default(50),
  warmupEnabled: z.boolean().default(true),
  warmupPlanId: z.string().uuid().optional().nullable(),
  credentials: z.record(z.unknown()),
});

@Injectable()
export class SendersWarmupService {
  private readonly encryptionKey =
    process.env.CREDENTIALS_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  constructor(private readonly infra: InfraService) {}

  async listSenders(workspaceId: string) {
    const rows = await this.infra.db
      .select({
        id: senderAccounts.id,
        provider: senderAccounts.provider,
        fromName: senderAccounts.fromName,
        fromEmail: senderAccounts.fromEmail,
        trackingDomain: senderAccounts.trackingDomain,
        dailyLimit: senderAccounts.dailyLimit,
        warmupEnabled: senderAccounts.warmupEnabled,
        warmupPlanId: senderAccounts.warmupPlanId,
        warmupDay: senderAccounts.warmupDay,
        healthScore: senderAccounts.healthScore,
        isActive: senderAccounts.isActive,
        createdAt: senderAccounts.createdAt,
      })
      .from(senderAccounts)
      .where(eq(senderAccounts.workspaceId, workspaceId));

    const today = new Date().toISOString().slice(0, 10);
    const enriched = await Promise.all(
      rows.map(async (sender) => {
        const sentToday = Number(
          (await this.infra.redis.get(`sender:${sender.id}:sent:${today}`)) ?? 0,
        );
        return { ...sender, sentToday };
      }),
    );
    return enriched;
  }

  async createSender(workspaceId: string, body: unknown) {
    const dto = parseWithZod(CreateSenderSchema, body);
    const encryptedCredentials = encryptSecret(JSON.stringify(dto.credentials), this.encryptionKey);

    const [created] = await this.infra.db
      .insert(senderAccounts)
      .values({
        workspaceId,
        provider: dto.provider,
        fromName: dto.fromName,
        fromEmail: dto.fromEmail.toLowerCase(),
        replyToEmail: dto.replyToEmail ?? null,
        trackingDomain: dto.trackingDomain ?? null,
        encryptedCredentials,
        dailyLimit: dto.dailyLimit,
        warmupEnabled: dto.warmupEnabled,
        warmupPlanId: dto.warmupPlanId ?? null,
      })
      .returning({
        id: senderAccounts.id,
        provider: senderAccounts.provider,
        fromName: senderAccounts.fromName,
        fromEmail: senderAccounts.fromEmail,
        dailyLimit: senderAccounts.dailyLimit,
        warmupEnabled: senderAccounts.warmupEnabled,
      });

    return created;
  }

  async verifySender(workspaceId: string, senderId: string) {
    const [sender] = await this.infra.db
      .select()
      .from(senderAccounts)
      .where(and(eq(senderAccounts.workspaceId, workspaceId), eq(senderAccounts.id, senderId)));
    if (!sender) throw new NotFoundException('Sender account not found');

    const rawCreds = JSON.parse(
      decryptSecret(sender.encryptedCredentials, this.encryptionKey),
    ) as Record<string, unknown>;

    const adapter = createEmailProvider(sender.provider as ProviderType, rawCreds);
    const connection = await adapter.verifyConnection();
    const domain = sender.fromEmail.split('@')[1];
    const dns = await checkDomainDeliverabilityDns(domain);

    return { connection, dns };
  }

  async listWarmupPlans(workspaceId: string) {
    const plans = await this.infra.db
      .select()
      .from(warmupPlans)
      .where(eq(warmupPlans.workspaceId, workspaceId));

    return plans.map((plan) => ({
      ...plan,
      preview30Days: generateWarmupPreview(plan, 30),
    }));
  }

  async createWarmupPlan(workspaceId: string, dto: CreateWarmupPlanDto) {
    const [created] = await this.infra.db
      .insert(warmupPlans)
      .values({
        workspaceId,
        name: dto.name,
        isShared: dto.isShared,
        startDailyCap: dto.startDailyCap,
        dailyIncrement: dto.dailyIncrement,
        maxDailyCap: dto.maxDailyCap,
        customSchedule: dto.customSchedule ?? [],
      })
      .returning();

    return {
      ...created,
      day1Cap: resolveWarmupDailyCap(created, 1),
      preview30Days: generateWarmupPreview(created, 30),
    };
  }

  async deleteSender(workspaceId: string, id: string) {
    await this.infra.db
      .delete(senderAccounts)
      .where(and(eq(senderAccounts.workspaceId, workspaceId), eq(senderAccounts.id, id)));
    return { ok: true };
  }

  async deleteWarmupPlan(workspaceId: string, id: string) {
    await this.infra.db
      .delete(warmupPlans)
      .where(and(eq(warmupPlans.workspaceId, workspaceId), eq(warmupPlans.id, id)));
    return { ok: true };
  }
}

@Controller('senders')
export class SendersController {
  constructor(private readonly service: SendersWarmupService) {}

  @Get()
  list(@WorkspaceId() wsId: string) {
    return this.service.listSenders(wsId);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.createSender(wsId, body);
  }

  @Post(':id/verify')
  verify(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.verifySender(wsId, id);
  }

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.deleteSender(wsId, id);
  }
}

@Controller('warmup-plans')
export class WarmupPlansController {
  constructor(private readonly service: SendersWarmupService) {}

  @Get()
  list(@WorkspaceId() wsId: string) {
    return this.service.listWarmupPlans(wsId);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.createWarmupPlan(wsId, parseWithZod(CreateWarmupPlanSchema, body));
  }

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.deleteWarmupPlan(wsId, id);
  }
}

@Module({
  controllers: [SendersController, WarmupPlansController],
  providers: [SendersWarmupService],
  exports: [SendersWarmupService],
})
export class SendersWarmupModule {}
