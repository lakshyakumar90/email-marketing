import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { getMailboxWindow, senderAccounts, warmupPlans } from '@mailforge/db';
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
import { executiveGrant } from '@mailforge/db';
import { parseWithZod, WorkspaceId, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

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

  private verificationTimer?: ReturnType<typeof setInterval>;
  constructor(private readonly infra: InfraService) {}
  onModuleInit() {
    void this.verifyDueSenders();
    this.verificationTimer = setInterval(() => void this.verifyDueSenders(), 3600000);
  }
  onModuleDestroy() { if (this.verificationTimer) clearInterval(this.verificationTimer); }
  private async verifyDueSenders() {
    try {
      const rows = await this.infra.db.select({id: senderAccounts.id, workspaceId: senderAccounts.workspaceId}).from(senderAccounts);
      for (const sender of rows) {
        const lock = await this.infra.redis.set(`sender-verification-lock:${sender.id}`, '1', 'EX', 300, 'NX');
        if (!lock) continue;
        try {
          const raw = await this.infra.redis.get(`sender-verification:${sender.id}`);
          if (!raw || Date.now() - Date.parse(JSON.parse(raw).checkedAt) >= 86400000) await this.verifySender(sender.workspaceId, sender.id);
        } catch (error) { console.error('Sender verification failed', sender.id, error instanceof Error ? error.message : 'Unknown error'); }
        finally { await this.infra.redis.del(`sender-verification-lock:${sender.id}`); }
      }
    } catch (error) { console.error('Daily sender verification unavailable'); }
  }

  async listSenders(workspaceId: string, ownerId?: string) {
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
      .where(and(eq(senderAccounts.workspaceId, workspaceId), ownerId ? executiveGrant(workspaceId, ownerId, 'sender', senderAccounts.id) : undefined));

    const enriched = await Promise.all(
      rows.map(async (sender) => {
        let effectiveCap = sender.dailyLimit;
        if (sender.warmupEnabled && sender.warmupPlanId) {
          const [plan] = await this.infra.db.select().from(warmupPlans)
            .where(eq(warmupPlans.id, sender.warmupPlanId));
          if (plan) effectiveCap = Math.min(effectiveCap, resolveWarmupDailyCap(plan, sender.warmupDay));
        }
        const quota = await getMailboxWindow(this.infra.db, sender.id, effectiveCap);
        const cached = await this.infra.redis.get(`sender-verification:${sender.id}`);
        const verification = cached ? JSON.parse(cached) : null;
        return { ...sender, sentToday: quota.used, quota, verification, spfOk: verification?.dns?.hasSpf ?? false, dmarcOk: verification?.dns?.hasDmarc ?? false };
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

    const result = { connection, dns, checkedAt: new Date().toISOString() };
    await this.infra.redis.set(`sender-verification:${sender.id}`, JSON.stringify(result));
    return result;
  }

  async updateSender(workspaceId: string, id: string, body: unknown) {
    const patch = parseWithZod(z.object({dailyLimit: z.number().int().min(1).max(100000).optional(), isActive: z.boolean().optional(), warmupEnabled: z.boolean().optional(), warmupPlanId: z.string().uuid().nullable().optional()}), body);
    if (patch.warmupPlanId) {
      const [plan] = await this.infra.db.select({id:warmupPlans.id}).from(warmupPlans)
        .where(and(eq(warmupPlans.workspaceId,workspaceId),eq(warmupPlans.id,patch.warmupPlanId)));
      if (!plan) throw new NotFoundException('Warmup plan not found');
    }
    const [updated] = await this.infra.db.update(senderAccounts).set({
      ...patch, ...(patch.warmupPlanId ? {warmupDay:1} : {})
    }).where(and(eq(senderAccounts.workspaceId, workspaceId), eq(senderAccounts.id, id))).returning({id: senderAccounts.id});
    if (!updated) throw new NotFoundException('Sender account not found');
    return updated;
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

  async saveSchedule(workspaceId:string,id:string,body:unknown) {
    const {customSchedule}=parseWithZod(CreateWarmupPlanSchema.pick({customSchedule:true}).required(),body);
    const [plan]=await this.infra.db.update(warmupPlans).set({customSchedule})
      .where(and(eq(warmupPlans.workspaceId,workspaceId),eq(warmupPlans.id,id))).returning();
    if (!plan) throw new NotFoundException('Warmup plan not found');
    return plan;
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
  list(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.listSenders(member.workspaceId, member.selectedExecutiveId);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.createSender(wsId, body);
  }

  @Patch(':id')
  update(@WorkspaceId() wsId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.service.updateSender(wsId, id, body);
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

  @Patch(':id')
  save(@WorkspaceId() wsId:string,@Param('id') id:string,@Body() body:unknown) {
    return this.service.saveSchedule(wsId,id,body);
  }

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
