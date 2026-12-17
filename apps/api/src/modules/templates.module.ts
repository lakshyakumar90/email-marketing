import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { templates } from '@mailforge/db';
import { renderPersonalization, type LeadTemplateContext } from '@mailforge/email-engine';
import { CreateTemplateSchema, type CreateTemplateDto } from '@mailforge/shared';
import { and, desc, eq } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { executiveGrant } from '@mailforge/db';
import { parseWithZod, WorkspaceId, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

@Injectable()
export class TemplatesService {
  constructor(private readonly infra: InfraService) {}

  findAll(workspaceId: string, ownerId?: string) {
    return this.infra.db
      .select()
      .from(templates)
      .where(and(eq(templates.workspaceId, workspaceId), ownerId ? executiveGrant(workspaceId, ownerId, 'template', templates.id) : undefined))
      .orderBy(desc(templates.updatedAt));
  }

  async create(workspaceId: string, dto: CreateTemplateDto) {
    const [created] = await this.infra.db
      .insert(templates)
      .values({
        workspaceId,
        name: dto.name,
        subject: dto.subject,
        editorMode: dto.editorMode,
        htmlContent: dto.htmlContent,
        textContent: dto.textContent ?? null,
        designJson: dto.designJson ?? null,
      })
      .returning();
    return created;
  }

  async update(workspaceId: string, id: string, dto: CreateTemplateDto) {
    const [updated] = await this.infra.db
      .update(templates)
      .set({
        name: dto.name,
        subject: dto.subject,
        editorMode: dto.editorMode,
        htmlContent: dto.htmlContent,
        textContent: dto.textContent ?? null,
        designJson: dto.designJson ?? null,
        updatedAt: new Date(),
      })
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.id, id)))
      .returning();
    if (!updated) throw new NotFoundException('Template not found');
    return updated;
  }

  preview(subject: string, htmlContent: string, sampleLead: LeadTemplateContext) {
    return {
      renderedSubject: renderPersonalization(subject, sampleLead, { escapeValues: false }),
      renderedHtml: renderPersonalization(htmlContent, sampleLead, { escapeValues: true }),
    };
  }

  async remove(workspaceId: string, id: string) {
    await this.infra.db
      .delete(templates)
      .where(and(eq(templates.workspaceId, workspaceId), eq(templates.id, id)));
    return { ok: true };
  }
}

@Controller('templates')
export class TemplatesController {
  constructor(private readonly service: TemplatesService) {}

  @Get()
  list(@WorkspaceMemberParam() member: WorkspaceMember) {
    return this.service.findAll(member.workspaceId, member.selectedExecutiveId);
  }

  @Post()
  create(@WorkspaceId() wsId: string, @Body() body: unknown) {
    return this.service.create(wsId, parseWithZod(CreateTemplateSchema, body));
  }

  @Put(':id')
  update(@WorkspaceId() wsId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.service.update(wsId, id, parseWithZod(CreateTemplateSchema, body));
  }

  @Post('preview')
  preview(@Body() body: { subject: string; htmlContent: string; sampleLead: LeadTemplateContext }) {
    return this.service.preview(body.subject, body.htmlContent, body.sampleLead);
  }

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.remove(wsId, id);
  }
}

@Module({
  controllers: [TemplatesController],
  providers: [TemplatesService],
  exports: [TemplatesService],
})
export class TemplatesModule {}
