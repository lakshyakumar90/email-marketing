import { Body, Controller, Delete, Get, Injectable, Module, Param, Post } from '@nestjs/common';
import { listLeads, lists } from '@mailforge/db';
import { CreateListSchema, type CreateListDto } from '@mailforge/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId } from '../common/request.utils';

@Injectable()
export class ListsService {
  constructor(private readonly infra: InfraService) {}

  async findAll(workspaceId: string) {
    return this.infra.db
      .select({
        id: lists.id,
        name: lists.name,
        description: lists.description,
        createdAt: lists.createdAt,
        leadCount: sql<number>`count(${listLeads.leadId})::int`,
      })
      .from(lists)
      .leftJoin(listLeads, eq(lists.id, listLeads.listId))
      .where(eq(lists.workspaceId, workspaceId))
      .groupBy(lists.id);
  }

  async create(workspaceId: string, dto: CreateListDto) {
    const [created] = await this.infra.db
      .insert(lists)
      .values({ workspaceId, name: dto.name, description: dto.description ?? null })
      .returning();
    return created;
  }

  async addLeads(listId: string, leadIds: string[]) {
    if (!leadIds.length) return { added: 0 };
    await this.infra.db
      .insert(listLeads)
      .values(leadIds.map((leadId) => ({ listId, leadId })))
      .onConflictDoNothing();
    return { added: leadIds.length };
  }

  async removeLeads(listId: string, leadIds: string[]) {
    if (!leadIds.length) return { removed: 0 };
    await this.infra.db
      .delete(listLeads)
      .where(and(eq(listLeads.listId, listId), inArray(listLeads.leadId, leadIds)));
    return { removed: leadIds.length };
  }

  async remove(workspaceId: string, id: string) {
    await this.infra.db
      .delete(lists)
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.id, id)));
    return { ok: true };
  }
}

@Controller('lists')
export class ListsController {
  constructor(private readonly service: ListsService) {}

  @Get()
  findAll(@WorkspaceId() wsId: string) {
    return this.service.findAll(wsId);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.create(wsId, parseWithZod(CreateListSchema, body));
  }

  @Post(':id/leads')
  addLeads(@Param('id') id: string, @Body() body: { leadIds: string[] }) {
    return this.service.addLeads(id, body.leadIds ?? []);
  }

  @Delete(':id/leads')
  removeLeads(@Param('id') id: string, @Body() body: { leadIds: string[] }) {
    return this.service.removeLeads(id, body.leadIds ?? []);
  }

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.remove(wsId, id);
  }
}

@Module({
  controllers: [ListsController],
  providers: [ListsService],
  exports: [ListsService],
})
export class ListsModule {}
