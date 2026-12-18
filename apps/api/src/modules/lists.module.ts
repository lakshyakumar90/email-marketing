import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { contactEnrollmentEvents, leads, listLeads, lists } from '@mailforge/db';
import { CreateListSchema, LeadPoolSchema, type CreateListDto, type LeadPool } from '@mailforge/shared';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

@Injectable()
export class ListsService {
  constructor(private readonly infra: InfraService) {}

  async counts(workspaceId: string, ownerId?: string, pool: LeadPool = 'bulk') {
    const [counts] = await this.infra.db.select({
      total: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${leads.status}='active')::int`,
    }).from(leads).where(and(
      eq(leads.workspaceId, workspaceId),
      eq(leads.pool, pool),
      ownerId ? and(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified')) : undefined,
    ));
    return counts;
  }

  async findAll(workspaceId: string, ownerId?: string, pool: LeadPool = 'bulk') {
    return this.infra.db
      .select({
        id: lists.id,
        name: lists.name,
        description: lists.description,
        pool: lists.pool,
        createdAt: lists.createdAt,
        leadCount: sql<number>`count(${leads.id})::int`,
      })
      .from(lists)
      .leftJoin(listLeads, eq(lists.id, listLeads.listId))
      .leftJoin(leads, and(eq(leads.id, listLeads.leadId), eq(leads.workspaceId, workspaceId), eq(leads.pool, pool),
        ownerId ? and(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified')) : undefined))
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.pool, pool), ownerId ? eq(lists.ownerId, ownerId) : undefined))
      .groupBy(lists.id);
  }

  async create(workspaceId: string, dto: CreateListDto, ownerId?: string) {
    const [created] = await this.infra.db
      .insert(lists)
      .values({ workspaceId, ownerId, pool: dto.pool ?? 'bulk', name: dto.name, description: dto.description ?? null })
      .returning();
    return created;
  }

  async updateMembership(workspaceId: string, listId: string, leadIds: string[], add: boolean, ownerId?: string) {
    const ids = [...new Set(leadIds)];
    if (!ids.length) return 0;
    return this.infra.db.transaction(async tx => {
      const [list] = await tx.select({ id: lists.id, ownerId: lists.ownerId, pool: lists.pool }).from(lists)
        .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, listId), ownerId ? eq(lists.ownerId, ownerId) : undefined)).for('key share');
      if (!list) throw new NotFoundException('List not found');

      const eligible = await tx.select({ id: leads.id }).from(leads)
        .where(and(
          eq(leads.workspaceId, workspaceId),
          eq(leads.pool, list.pool),
          inArray(leads.id, ids),
          ownerId ? and(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified')) : undefined,
        )).for('key share');
      if (eligible.length !== ids.length) throw new NotFoundException('Lead not found');

      if (add) {
        const inserted = await tx.insert(listLeads).values(ids.map(leadId => ({ listId, leadId })))
          .onConflictDoNothing().returning({ id: listLeads.leadId });
        if (inserted.length) {
          await tx.insert(contactEnrollmentEvents).values(inserted.map(({ id }) => ({
            workspaceId, leadId: id, ownerId: list.ownerId, eventType: 'upsert',
          })));
        }
        return inserted.length;
      }
      const deleted = await tx.delete(listLeads)
        .where(and(eq(listLeads.listId, listId), inArray(listLeads.leadId, ids)))
        .returning({ id: listLeads.leadId });
      return deleted.length;
    });
  }

  async remove(workspaceId: string, id: string, ownerId?: string) {
    const deleted = await this.infra.db
      .delete(lists)
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, id), ownerId ? eq(lists.ownerId, ownerId) : undefined))
      .returning({ id: lists.id });
    if (!deleted.length) throw new NotFoundException('List not found');
    return { ok: true };
  }
}

@Controller('lists')
export class ListsController {
  constructor(private readonly service: ListsService) {}

  @Get('counts')
  counts(@WorkspaceMemberParam() member: WorkspaceMember, @Query('pool') pool?: string) {
    const resolvedPool = pool ? parseWithZod(LeadPoolSchema, pool) : 'bulk';
    return this.service.counts(member.workspaceId, member.role === 'executive' ? member.id : member.selectedExecutiveId, resolvedPool);
  }

  @Get()
  findAll(@WorkspaceMemberParam() member: WorkspaceMember, @Query('pool') pool?: string) {
    const resolvedPool = pool ? parseWithZod(LeadPoolSchema, pool) : 'bulk';
    return this.service.findAll(member.workspaceId, member.role === 'executive' ? member.id : member.selectedExecutiveId, resolvedPool);
  }

  @Post()
  create(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    return this.service.create(member.workspaceId, parseWithZod(CreateListSchema, body), member.role === 'executive' ? member.id : member.selectedExecutiveId);
  }

  @Post(':id/leads')
  async addLeads(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string, @Body() body: { leadIds: string[] }) {
    return { added: await this.service.updateMembership(member.workspaceId, id, body.leadIds ?? [], true, member.role === 'executive' ? member.id : member.selectedExecutiveId) };
  }

  @Delete(':id/leads')
  async removeLeads(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string, @Body() body: { leadIds: string[] }) {
    return { removed: await this.service.updateMembership(member.workspaceId, id, body.leadIds ?? [], false, member.role === 'executive' ? member.id : member.selectedExecutiveId) };
  }

  @Delete(':id')
  remove(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.remove(member.workspaceId, id, member.role === 'executive' ? member.id : member.selectedExecutiveId);
  }
}

@Module({
  controllers: [ListsController],
  providers: [ListsService],
  exports: [ListsService],
})
export class ListsModule {}
