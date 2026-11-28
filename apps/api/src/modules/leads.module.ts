import {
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
  Query,
  Res,
} from '@nestjs/common';
import { leads, listLeads, lists } from '@mailforge/db';
import {
  CreateLeadSchema,
  CursorPaginationSchema,
  UpdateLeadSchema,
  type CreateLeadDto,
  type CursorPaginationQuery,
  type PaginatedResponse,
  type UpdateLeadDto,
} from '@mailforge/shared';
import { and, asc, eq, gt, ilike, inArray, or } from 'drizzle-orm';
import type { Response } from 'express';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId } from '../common/request.utils';

@Injectable()
export class LeadsService {
  constructor(private readonly infra: InfraService) {}

  async columns(workspaceId: string) {
    const value = await this.infra.redis.get(`lead-columns:${workspaceId}`);
    return value ? JSON.parse(value) : null;
  }
  async saveColumns(workspaceId: string, columns: string[]) {
    const names = [...new Set(columns.filter(c => typeof c === 'string').map(c => c.trim()).filter(Boolean))];
    await this.infra.redis.set(`lead-columns:${workspaceId}`, JSON.stringify(names));
    return names;
  }
  async list(
    workspaceId: string,
    query: CursorPaginationQuery & { listId?: string },
  ): Promise<PaginatedResponse<typeof leads.$inferSelect>> {
    const conditions = [eq(leads.workspaceId, workspaceId)];
    if (query.cursor) {
      conditions.push(gt(leads.id, query.cursor));
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      const searchCond = or(
        ilike(leads.email, pattern),
        ilike(leads.firstName, pattern),
        ilike(leads.company, pattern),
      );
      if (searchCond) conditions.push(searchCond);
    }

    const rows = await this.infra.db
      .select()
      .from(leads)
      .where(and(...conditions))
      .orderBy(asc(leads.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    const memberships = items.length ? await this.infra.db.select({leadId: listLeads.leadId, name: lists.name}).from(listLeads).innerJoin(lists, eq(lists.id, listLeads.listId)).where(and(inArray(listLeads.leadId, items.map(item => item.id)), eq(lists.workspaceId, workspaceId))) : [];
    return { items: items.map(item => ({...item, lists: memberships.filter(m => m.leadId === item.id).map(m => m.name)})), nextCursor, hasMore };
  }

  async create(workspaceId: string, dto: CreateLeadDto) {
    const [created] = await this.infra.db
      .insert(leads)
      .values({
        workspaceId,
        email: dto.email,
        firstName: dto.firstName ?? null,
        lastName: dto.lastName ?? null,
        company: dto.company ?? null,
        website: dto.website ?? null,
        phone: dto.phone ?? null,
        customFields: dto.customFields ?? {},
      })
      .onConflictDoUpdate({
        target: [leads.workspaceId, leads.email],
        set: {
          firstName: dto.firstName ?? null,
          lastName: dto.lastName ?? null,
          company: dto.company ?? null,
          website: dto.website ?? null,
          phone: dto.phone ?? null,
          customFields: dto.customFields ?? {},
          updatedAt: new Date(),
        },
      })
      .returning();

    if (dto.listIds?.length) {
      await this.infra.db
        .insert(listLeads)
        .values(dto.listIds.map((listId) => ({ listId, leadId: created.id })))
        .onConflictDoNothing();
    }
    return created;
  }

  async update(workspaceId: string, id: string, dto: UpdateLeadDto) {
    const { listIds, ...fields } = dto;
    const [updated] = await this.infra.db
      .update(leads)
      .set({ ...fields, updatedAt: new Date() })
      .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, id)))
      .returning();

    if (!updated) throw new NotFoundException('Lead not found');
    if (dto.listIds !== undefined) {
      await this.infra.db.delete(listLeads).where(eq(listLeads.leadId, id));
      if (dto.listIds.length) await this.infra.db.insert(listLeads).values(dto.listIds.map(listId => ({listId, leadId: id}))).onConflictDoNothing();
    }
    return updated;
  }

  async bulkDelete(workspaceId: string, ids: string[]) {
    if (!ids.length) return { deleted: 0 };
    const deleted = await this.infra.db
      .delete(leads)
      .where(and(eq(leads.workspaceId, workspaceId), inArray(leads.id, ids)))
      .returning({ id: leads.id });
    return { deleted: deleted.length };
  }

  async enqueueCsvImport(workspaceId: string, payload: { csvText: string; listIds?: string[] }) {
    const job = await this.infra.queues.csvImport.add('import-csv', {
      workspaceId,
      csvText: payload.csvText,
      listIds: payload.listIds ?? [],
    });
    return { jobId: job.id, status: 'queued' };
  }

  async exportCsv(workspaceId: string): Promise<string> {
    const rows = await this.infra.db
      .select()
      .from(leads)
      .where(eq(leads.workspaceId, workspaceId))
      .orderBy(asc(leads.id))
      .limit(50_000);

    const header = 'email,first_name,last_name,company,website,phone,status,custom_fields';
    const lines = rows.map((r) =>
      [
        r.email,
        r.firstName ?? '',
        r.lastName ?? '',
        r.company ?? '',
        r.website ?? '',
        r.phone ?? '',
        r.status,
        JSON.stringify(r.customFields ?? {}).replace(/"/g, '""'),
      ]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(','),
    );
    return [header, ...lines].join('\n');
  }
}

@Controller('leads')
export class LeadsController {
  constructor(private readonly service: LeadsService) {}

  @Get('columns')
  columns(@WorkspaceId() wsId: string) { return this.service.columns(wsId); }
  @Post('columns')
  saveColumns(@WorkspaceId() wsId: string, @Body() body: {columns: string[]}) { return this.service.saveColumns(wsId, body.columns); }

  @Get()
  list(@WorkspaceId() wsId: string, @Query() rawQuery: Record<string, unknown>) {
    const query = parseWithZod(CursorPaginationSchema, rawQuery);
    return this.service.list(wsId, query);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    const dto = parseWithZod(CreateLeadSchema, body);
    return this.service.create(wsId, dto);
  }

  @Patch(':id')
  update(@WorkspaceId() wsId: string, @Param('id') id: string, @Body() body: unknown) {
    const dto = parseWithZod(UpdateLeadSchema, body);
    return this.service.update(wsId, id, dto);
  }

  @Delete('bulk')
  bulkDelete(@WorkspaceId() wsId: string, @Body() body: { ids: string[] }) {
    return this.service.bulkDelete(wsId, body.ids ?? []);
  }

  @Post('import/csv')
  importCsv(@WorkspaceId() wsId: string, @Body() body: { csvText: string; listIds?: string[] }) {
    return this.service.enqueueCsvImport(wsId, body);
  }

  @Get('export/csv')
  async exportCsv(@WorkspaceId() wsId: string, @Res() res: Response) {
    const csv = await this.service.exportCsv(wsId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mailforge-leads.csv"');
    res.send(csv);
  }
}

@Module({
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
