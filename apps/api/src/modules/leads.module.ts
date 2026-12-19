import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Request } from 'express';
import { Readable } from 'node:stream';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import {
  campaigns,
  campaignRecipients,
  contactEnrollmentEvents,
  contactIdentities,
  leads,
  listLeads,
  lists,
  suppressionEntries,
  templates,
  users,
  workspaces,
} from '@mailforge/db';
import { validateEmailPreSend } from '@mailforge/email-engine';
import {
  CreateLeadSchema,
  CursorPaginationSchema,
  LeadPoolSchema,
  UpdateLeadSchema,
  serializeCsvRecords,
  normalizeContactColumns,
  normalizeEmailAddress,
  parseLeadCsv,
  createLeadCsvParser,
  type CreateLeadDto,
  type CursorPaginationQuery,
  type LeadPool,
  type PaginatedResponse,
  type UpdateLeadDto,
} from '@mailforge/shared';
import { and, asc, eq, exists, getTableColumns, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import { InfraService } from '../common/infra.module';
import { parseWithZod, WorkspaceId, WorkspaceMemberParam, WorkspaceUserId, type WorkspaceMember } from '../common/request.utils';

@Injectable()
export class LeadsService {
  constructor(private readonly infra: InfraService) {}

  async columns(workspaceId: string) {
    const value = await this.infra.redis.get(`lead-columns:${workspaceId}`);
    return value ? normalizeContactColumns(JSON.parse(value)) : null;
  }
  async saveColumns(workspaceId: string, columns: string[]) {
    const names = normalizeContactColumns(columns.filter(c => typeof c === 'string'));
    await this.infra.redis.set(`lead-columns:${workspaceId}`, JSON.stringify(names));
    return names;
  }
  async list(
    workspaceId: string,
    query: CursorPaginationQuery & { pool?: LeadPool; listId?: string; unassigned?: boolean; status?: string; template?: string; ownerIdFilter?: string },
    ownerId?: string,
  ): Promise<PaginatedResponse<typeof leads.$inferSelect & { ownerName?: string | null; ownerEmail?: string | null }>> {
    const pool = query.pool ?? 'bulk';
    const conditions = [eq(leads.workspaceId, workspaceId), eq(leads.pool, pool)];
    if (ownerId) {
      conditions.push(eq(leads.ownerId, ownerId), ne(leads.status, 'qualified'));
    } else if (query.ownerIdFilter === 'admin') {
      conditions.push(isNull(leads.ownerId));
    } else if (query.ownerIdFilter) {
      conditions.push(eq(leads.ownerId, query.ownerIdFilter));
    }
    if (query.listId) conditions.push(this.listMembership(workspaceId, query.listId, ownerId));
    if (query.cursor) {
      conditions.push(gt(leads.id, query.cursor));
    }
    const lastTemplate = sql<string | null>`(
      SELECT t.name FROM campaign_recipients cr
      JOIN campaigns c ON c.id = cr.campaign_id AND c.workspace_id = ${workspaceId}
      JOIN templates t ON t.id = c.template_id AND t.workspace_id = c.workspace_id
      WHERE cr.lead_id = "leads"."id" AND cr.sent_at IS NOT NULL
      ORDER BY cr.sent_at DESC, cr.id DESC LIMIT 1
    )`;
    const membershipsForLead = this.infra.db.select({ id: lists.id }).from(listLeads)
      .innerJoin(lists, eq(lists.id, listLeads.listId))
      .where(and(eq(listLeads.leadId, leads.id), eq(lists.workspaceId, workspaceId),
        ownerId ? eq(lists.ownerId, ownerId) : undefined));
    if (query.unassigned) conditions.push(sql`NOT EXISTS (${membershipsForLead})`);
    if (query.status) conditions.push(eq(leads.status, query.status));
    if (!ownerId && query.template) conditions.push(sql`${lastTemplate} = ${query.template}`);
    if (query.search) {
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(sql`(
        concat_ws(' ', ${leads.email}, ${leads.firstName}, ${leads.lastName},
          ${leads.company}, ${leads.website}, ${leads.phone}, ${leads.status}, ${leads.customFields}::text)
          ILIKE ${pattern}
        OR EXISTS (
          SELECT 1 FROM list_leads ll JOIN lists l ON l.id = ll.list_id
          WHERE ll.lead_id = ${leads.id} AND l.workspace_id = ${workspaceId}
            AND l.name ILIKE ${pattern} ${ownerId ? sql`AND l.owner_id = ${ownerId}` : sql``}
        )
      )`);
    }

    const rows = await this.infra.db
      .select({
        ...getTableColumns(leads),
        lastTemplate: ownerId ? sql<null>`NULL` : lastTemplate,
        ownerName: ownerId ? sql<null>`NULL` : users.name,
        ownerEmail: ownerId ? sql<null>`NULL` : users.email,
      })
      .from(leads)
      .leftJoin(users, and(eq(users.id, leads.ownerId), eq(users.workspaceId, workspaceId)))
      .where(and(...conditions))
      .orderBy(asc(leads.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    const memberships = items.length ? await this.infra.db.select({leadId: listLeads.leadId, name: lists.name}).from(listLeads).innerJoin(lists, eq(lists.id, listLeads.listId)).where(and(inArray(listLeads.leadId, items.map(item => item.id)), eq(lists.workspaceId, workspaceId), ownerId ? eq(lists.ownerId, ownerId) : undefined)) : [];
    const listsByLead = new Map<string, string[]>();
    for (const { leadId, name } of memberships) {
      const names = listsByLead.get(leadId) ?? [];
      names.push(name);
      listsByLead.set(leadId, names);
    }
    return { items: items.map(item => ({ ...item, lists: listsByLead.get(item.id) ?? [] })), nextCursor, hasMore };
  }

  private async resolveCanonicalIdentity(tx: Parameters<Parameters<InfraService['db']['transaction']>[0]>[0], canonicalEmail: string) {
    await tx
      .insert(contactIdentities)
      .values({ canonicalEmail })
      .onConflictDoNothing({ target: contactIdentities.canonicalEmail });
    const [identity] = await tx
      .select({ id: contactIdentities.id })
      .from(contactIdentities)
      .where(eq(contactIdentities.canonicalEmail, canonicalEmail));
    return identity.id;
  }

  async listOwners(workspaceId: string) {
    return this.infra.db
      .select({ id: users.id, name: users.name, email: users.email, role: users.role })
      .from(users)
      .where(and(eq(users.workspaceId, workspaceId), inArray(users.role, ['owner', 'admin', 'executive']), isNull(users.disabledAt)))
      .orderBy(asc(users.name));
  }

  async create(member: WorkspaceMember, dto: CreateLeadDto) {
    const workspaceId = member.workspaceId;
    const pool = dto.pool ?? 'bulk';
    const email = normalizeEmailAddress(dto.email);
    const validation = await validateEmailPreSend(email, { checkMx: process.env.NODE_ENV !== 'test', verifySmtp: process.env.NODE_ENV !== 'test' });
    if (!validation.safeToSend) {
      throw new BadRequestException(`Email verification failed: ${validation.reason ?? 'invalid_email'}`);
    }
    if (member.role === 'executive' && dto.ownerId && dto.ownerId !== member.id) {
      throw new ForbiddenException('Executives can only create contacts in their own master list');
    }
    const targetOwnerId = member.role === 'executive' ? member.id : (member.selectedExecutiveId ?? dto.ownerId ?? null);

    return this.infra.db.transaction(async tx => {
      if (targetOwnerId && member.role !== 'executive') {
        const [target] = await tx.select({ id: users.id }).from(users).where(and(
          eq(users.workspaceId, workspaceId),
          eq(users.id, targetOwnerId),
          inArray(users.role, ['admin', 'owner', 'executive']),
          isNull(users.disabledAt),
        )).for('key share');
        if (!target) throw new NotFoundException('Eligible workspace member not found');
      }
      await this.assertLists(tx, workspaceId, dto.listIds ?? [], targetOwnerId, pool);
      const identityId = await this.resolveCanonicalIdentity(tx, email);

      const [inserted] = await tx
        .insert(leads)
        .values({
          workspaceId,
          pool,
          ownerId: targetOwnerId,
          identityId,
          email,
          firstName: dto.firstName ?? null,
          lastName: dto.lastName ?? null,
          company: dto.company ?? null,
          website: dto.website ?? null,
          phone: dto.phone ?? null,
          customFields: dto.customFields ?? {},
        })
        .onConflictDoNothing()
        .returning();

      let lead = inserted;
      if (!lead) {
        const [existing] = await tx
          .select()
          .from(leads)
          .where(and(eq(leads.workspaceId, workspaceId), eq(leads.pool, pool), eq(leads.identityId, identityId)))
          .for('update');
        if (!existing) throw new ConflictException(`A contact with this email already exists in the ${pool} master list`);
        if (existing.ownerId !== targetOwnerId || existing.status === 'qualified') {
          throw new ConflictException(`A contact with this email already exists in the ${pool} master list`);
        }
        throw new ConflictException(`A contact with this email already exists in the ${pool} master list`);
      }

      if (dto.listIds?.length) {
        await tx
          .insert(listLeads)
          .values(dto.listIds.map((listId) => ({ listId, leadId: lead.id })))
          .onConflictDoNothing();
      }
      await tx.insert(contactEnrollmentEvents).values({
        workspaceId,
        leadId: lead.id,
        ownerId: lead.ownerId,
        eventType: 'upsert',
      });
      return lead;
    });
  }

  async update(member: WorkspaceMember, id: string, dto: UpdateLeadDto) {
    const workspaceId = member.workspaceId;
    const ownerScope = member.role === 'executive' ? member.id : undefined;
    return this.infra.db.transaction(async tx => {
      const [existing] = await tx
        .select()
        .from(leads)
        .where(and(
          eq(leads.workspaceId, workspaceId),
          eq(leads.id, id),
          ownerScope ? and(eq(leads.ownerId, ownerScope), ne(leads.status, 'qualified')) : undefined,
        ))
        .for('update');
      if (!existing) throw new NotFoundException('Lead not found');

      await this.assertLists(tx, workspaceId, dto.listIds ?? [], existing.ownerId, (existing.pool as LeadPool) ?? 'bulk');
      const { listIds, ownerId: _ignoredOwner, pool: _ignoredPool, email: rawEmail, ...fields } = dto;
      let nextIdentityId = existing.identityId;
      let nextEmail = existing.email;
      if (rawEmail !== undefined) {
        nextEmail = normalizeEmailAddress(rawEmail);
        const validation = await validateEmailPreSend(nextEmail, { checkMx: process.env.NODE_ENV !== 'test', verifySmtp: process.env.NODE_ENV !== 'test' });
        if (!validation.safeToSend) {
          throw new BadRequestException(`Email verification failed: ${validation.reason ?? 'invalid_email'}`);
        }
        nextIdentityId = await this.resolveCanonicalIdentity(tx, nextEmail);
        if (nextIdentityId !== existing.identityId) {
          const [collision] = await tx
            .select({ id: leads.id })
            .from(leads)
            .where(and(eq(leads.workspaceId, workspaceId), eq(leads.pool, existing.pool), eq(leads.identityId, nextIdentityId)));
          if (collision) {
            throw new ConflictException(`A contact with this email already exists in the ${existing.pool} master list`);
          }
        }
      }

      const [updated] = await tx
        .update(leads)
        .set({ ...fields, email: nextEmail, identityId: nextIdentityId, updatedAt: new Date() })
        .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, id)))
        .returning();

      if (dto.listIds !== undefined) {
        await tx.delete(listLeads).where(eq(listLeads.leadId, id));
        if (dto.listIds.length) await tx.insert(listLeads).values(dto.listIds.map(listId => ({listId, leadId: id}))).onConflictDoNothing();
      }
      await tx.insert(contactEnrollmentEvents).values({
        workspaceId,
        leadId: updated.id,
        ownerId: updated.ownerId,
        eventType: 'upsert',
      });
      return updated;
    });
  }

  async verifyBatch(
    member: WorkspaceMember,
    body: { pool?: LeadPool; listId?: string; leadIds?: string[]; cursor?: string; limit?: number },
  ) {
    const workspaceId = member.workspaceId;
    const pool = body.pool ?? 'bulk';
    const ownerId = member.role === 'executive' ? member.id : member.selectedExecutiveId;
    const limit = Math.max(1, Math.min(50, body.limit ?? 25));

    const conditions = [
      eq(leads.workspaceId, workspaceId),
      eq(leads.pool, pool),
      eq(leads.status, 'active'),
      ownerId ? eq(leads.ownerId, ownerId) : undefined,
      body.listId ? this.listMembership(workspaceId, body.listId, ownerId) : undefined,
      body.leadIds?.length ? inArray(leads.id, body.leadIds) : undefined,
      body.cursor ? gt(leads.id, body.cursor) : undefined,
    ];

    const rows = await this.infra.db
      .select({ id: leads.id, email: leads.email })
      .from(leads)
      .where(and(...conditions))
      .orderBy(asc(leads.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    let valid = 0;
    let bounced = 0;
    const invalidExamples: Array<{ email: string; reason: string }> = [];
    const permanentReasons = new Set([
      'invalid_syntax',
      'disposable_domain',
      'missing_mx_record',
      'mailbox_not_found',
    ]);

    for (let i = 0; i < items.length; i += 10) {
      const slice = items.slice(i, i + 10);
      await Promise.all(
        slice.map(async (lead) => {
          const address = normalizeEmailAddress(lead.email);
          const cacheKey = `verify:v3:${process.env.MAILFORGE_VERIFICATION_MODE === 'mx' ? 'mx' : 'smtp'}:${address}`;
          let verdict: { safeToSend: boolean; reason: string | null } | null = null;
          try {
            const cached = await this.infra.redis.get(cacheKey);
            if (cached) verdict = JSON.parse(cached) as { safeToSend: boolean; reason: string | null };
          } catch {
            // Ignore Redis read failures
          }
          if (!verdict) {
            const report = await validateEmailPreSend(address, {
              checkMx: process.env.NODE_ENV !== 'test',
              verifySmtp: process.env.NODE_ENV !== 'test',
            });
            verdict = { safeToSend: report.safeToSend, reason: report.reason };
            try {
              await this.infra.redis.set(
                cacheKey,
                JSON.stringify(verdict),
                'EX',
                report.safeToSend ? 900 : 60,
              );
            } catch {
              // Ignore Redis write failures
            }
          }

          if (verdict.safeToSend) {
            valid += 1;
            return;
          }

          const reason = verdict.reason ?? 'invalid_email';
          if (invalidExamples.length < 10) invalidExamples.push({ email: address, reason });

          if (!permanentReasons.has(reason)) return;
          bounced += 1;
          await this.infra.db.transaction(async (tx) => {
            await tx
              .update(leads)
              .set({ status: 'bounced', updatedAt: new Date() })
              .where(and(eq(leads.id, lead.id), eq(leads.workspaceId, workspaceId)));
            await tx
              .update(campaignRecipients)
              .set({ status: 'skipped', errorMessage: `Verification failed: ${reason}` })
              .where(and(eq(campaignRecipients.leadId, lead.id), eq(campaignRecipients.status, 'queued')));
            if (permanentReasons.has(reason)) {
              await tx
                .insert(suppressionEntries)
                .values({ workspaceId, pattern: address, reason: 'hard_bounce' })
                .onConflictDoNothing();
            }
          });
        }),
      );
    }

    return { checked: items.length, valid, bounced, nextCursor, hasMore, invalidExamples };
  }

  async bulkDelete(member: WorkspaceMember, ids: string[]) {
    if (!ids.length) return { deleted: 0 };
    const ownerScope = member.role === 'executive' ? member.id : undefined;
    const deleted = await this.infra.db
      .delete(leads)
      .where(and(
        eq(leads.workspaceId, member.workspaceId),
        inArray(leads.id, ids),
        ownerScope ? and(eq(leads.ownerId, ownerScope), ne(leads.status, 'qualified')) : undefined,
      ))
      .returning({ id: leads.id });
    return { deleted: deleted.length };
  }

  private async assertLists(
    db: Pick<InfraService['db'], 'select'>,
    workspaceId: string,
    ids: string[],
    ownerId?: string | null,
    pool: LeadPool = 'bulk',
  ) {
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return;
    const rows = await db.select({ id: lists.id }).from(lists)
      .where(and(eq(lists.workspaceId, workspaceId), eq(lists.pool, pool), inArray(lists.id, uniqueIds),
        ownerId === null ? isNull(lists.ownerId) : ownerId ? eq(lists.ownerId, ownerId) : undefined));
    if (rows.length !== uniqueIds.length) throw new NotFoundException('List not found');
  }

  async enqueueCsvImport(member: WorkspaceMember, payload: { importId: string; checksum: string; listIds?: string[] }) {
    const workspaceId = member.workspaceId;
    const ownerId = member.role === 'executive' ? member.id : member.selectedExecutiveId ?? null;
    const staged = await this.infra.pool.query<{ pool: LeadPool }>(
      'SELECT pool FROM csv_imports WHERE id = $1 AND workspace_id = $2 AND checksum = $3 AND owner_id IS NOT DISTINCT FROM $4::uuid AND expires_at > now()',
      [payload.importId, workspaceId, payload.checksum, ownerId],
    );
    if (!staged.rowCount) throw new NotFoundException('Import preview has expired or changed');
    const pool = staged.rows[0]?.pool === 'custom' ? 'custom' : 'bulk';
    await this.assertLists(this.infra.db, workspaceId, payload.listIds ?? [], ownerId, pool);
    const job = await this.infra.queues.csvImport.add('import-csv', {
      workspaceId,
      importId: payload.importId,
      checksum: payload.checksum,
      listIds: payload.listIds ?? [],
      pool,
    }, { jobId: payload.importId, removeOnComplete: { age: 86400 }, removeOnFail: { age: 86400 } });
    return { jobId: job.id, status: 'queued' };
  }

  private async countNewAddresses(workspaceId: string, emails: Set<string>, pool: LeadPool = 'bulk', client: Pick<typeof this.infra.pool, "query"> = this.infra.pool) {
    // Return counts only. The unique index arbitrates concurrent imports at insert time.
    const { rows } = await client.query<{ existing: number }>(
      'SELECT count(*)::int AS existing FROM leads WHERE workspace_id = $1 AND pool = $2 AND email = ANY($3::text[])',
      [workspaceId, pool, [...emails]],
    );
    return emails.size - rows[0].existing;
  }

  async previewCsv(member: WorkspaceMember, csvText: string, pool: LeadPool = 'bulk') {
    let rows: Array<Record<string, string>>;
    try {
      rows = parseLeadCsv(csvText);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Invalid CSV');
    }
    const address = z.string().email();
    const seen = new Set<string>();
    for (const row of rows) {
      const email = normalizeEmailAddress(row.email ?? '');
      if (address.safeParse(email).success) seen.add(email);
    }
    const checksum = createHash('sha256').update(csvText).digest('hex');
    const { rows: [staged] } = await this.infra.pool.query<{ id: string }>(
      'INSERT INTO csv_imports (workspace_id, checksum, csv_text, owner_id, pool) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [member.workspaceId, checksum, csvText, member.role === 'executive' ? member.id : member.selectedExecutiveId ?? null, pool],
    );
    await this.infra.pool.query('DELETE FROM csv_imports WHERE expires_at <= now()');
    const eligible = await this.countNewAddresses(member.workspaceId, seen, pool);
    return { importId: staged.id, checksum, total: rows.length, eligible, skipped: rows.length - eligible };
  }

  async previewCsvStream(member: WorkspaceMember, input: AsyncIterable<Buffer>, pool: LeadPool = 'bulk') {
    const client = await this.infra.pool.connect();
    const checksum = createHash('sha256');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const parser = createLeadCsvParser();
    const address = z.string().email();
    const seen = new Set<string>();
    let bytes = 0;
    let total = 0;
    const batch: Array<{ row_number: number; fields: Record<string, string> }> = [];
    try {
      await client.query('BEGIN');
      const { rows: [staged] } = await client.query<{ id: string }>(`
        INSERT INTO csv_imports (workspace_id, owner_id, checksum, csv_text, pool)
        VALUES ($1, $2, '', '', $3) RETURNING id
      `, [member.workspaceId, member.role === 'executive' ? member.id : member.selectedExecutiveId ?? null, pool]);

      async function flush() {
        if (!batch.length) return;
        await client.query(`
          INSERT INTO csv_import_staged_rows (import_id, row_number, fields)
          SELECT $1, row_number, fields
          FROM jsonb_to_recordset($2::jsonb) AS r(row_number integer, fields jsonb)
        `, [staged.id, JSON.stringify(batch)]);
        batch.length = 0;
      }

      function stage(row: Record<string, string>) {
        const email = normalizeEmailAddress(row.email ?? '');
        if (address.safeParse(email).success) seen.add(email);
        batch.push({ row_number: ++total + 1, fields: row });
      }

      for await (const chunk of input) {
        bytes += chunk.length;
        if (bytes > 25 * 1024 * 1024) throw new BadRequestException('CSV exceeds 25 MiB');
        checksum.update(chunk);
        for (const row of parser.write(decoder.decode(chunk, { stream: true }))) {
          stage(row);
          if (batch.length >= 500) await flush();
        }
      }
      for (const row of parser.write(decoder.decode())) stage(row);
      const last = parser.finish();
      if (last) stage(last);
      await flush();
      const hash = checksum.digest('hex');
      await client.query('UPDATE csv_imports SET checksum = $2 WHERE id = $1', [staged.id, hash]);
      const eligible = await this.countNewAddresses(member.workspaceId, seen, pool, client);
      await client.query('COMMIT');
      return { importId: staged.id, checksum: hash, total, eligible, skipped: total - eligible };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error instanceof Error && !('code' in error)) throw new BadRequestException(error.message);
      if (error instanceof TypeError && 'code' in error && error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA') {
        throw new BadRequestException('CSV must use UTF-8');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async checkImportAccess(member: WorkspaceMember, id: string) {
    const ownerId = member.role === 'executive' ? member.id : member.selectedExecutiveId ?? null;
    const preview = await this.infra.pool.query(
      'SELECT 1 FROM csv_imports WHERE workspace_id = $1 AND id = $2 AND ($3::uuid IS NULL OR owner_id = $3) AND expires_at > now()',
      [member.workspaceId, id, ownerId],
    );
    if (!preview.rowCount) throw new NotFoundException('Import not found');
    return ownerId;
  }

  async csvImportStatus(member: WorkspaceMember, id: string) {
    await this.checkImportAccess(member, id);
    const job = await this.infra.queues.csvImport.getJob(id);
    if (!job || job.data.workspaceId !== member.workspaceId) throw new NotFoundException('Import not found');
    return { status: await job.getState(), progress: job.progress, result: job.returnvalue ?? null };
  }

  async importReport(member: WorkspaceMember, id: string) {
    const ownerId = await this.checkImportAccess(member, id);
    const pool = this.infra.pool;
    return Readable.from((async function* () {
      yield 'row_number,reason\r\n';
      let cursor = 0;
      for (;;) {
        const { rows } = await pool.query<{ row_number: number; reason: string }>(`
          SELECT r.row_number, r.reason FROM csv_import_rows r
          JOIN csv_imports i ON i.id = r.import_id
          WHERE i.workspace_id = $1 AND i.id = $2 AND i.expires_at > now() AND r.row_number > $3 AND ($4::uuid IS NULL OR i.owner_id = $4)
          ORDER BY r.row_number LIMIT 500
        `, [member.workspaceId, id, cursor, ownerId]);
        if (!rows.length) break;
        for (const row of rows) yield `${row.row_number},${row.reason}\r\n`;
        cursor = rows[rows.length - 1].row_number;
      }
    })());
  }

  private listMembership(workspaceId: string, listId: string, ownerId?: string) {
    return exists(this.infra.db.select({ id: listLeads.leadId }).from(listLeads)
      .innerJoin(lists, eq(lists.id, listLeads.listId))
      .where(and(eq(listLeads.leadId, leads.id), eq(lists.id, listId), eq(lists.workspaceId, workspaceId),
        ownerId ? eq(lists.ownerId, ownerId) : undefined)));
  }

  async assign(workspaceId: string, actorId: string, input: { leadIds: string[]; ownerId: string | null; listId?: string }) {
    return this.infra.db.transaction(async tx => {
      await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for('update');
      if (input.ownerId) {
        const [target] = await tx.select({ id: users.id }).from(users).where(and(
          eq(users.workspaceId, workspaceId), eq(users.id, input.ownerId),
          inArray(users.role, ['admin', 'owner', 'executive']), isNull(users.disabledAt),
        )).for('key share');
        if (!target) throw new NotFoundException('Eligible workspace member not found');
      }
      const ids = new Set(input.leadIds);
      if (input.listId) {
        const [list] = await tx.select({ id: lists.id }).from(lists).where(and(
          eq(lists.workspaceId, workspaceId), eq(lists.id, input.listId),
        )).for('update');
        if (!list) throw new NotFoundException('List not found');
        const members = await tx.select({ id: listLeads.leadId }).from(listLeads).where(eq(listLeads.listId, list.id));
        for (const member of members) ids.add(member.id);
      }
      const selection = [...ids];
      if (selection.length > 5000) throw new BadRequestException('Assign no more than 5,000 prospects at once');
      if (selection.length) {
        const scope = and(eq(leads.workspaceId, workspaceId), ne(leads.status, 'qualified'), inArray(leads.id, selection));
        const prospects = await tx.select().from(leads).where(scope).for('update');
        if (prospects.length !== selection.length) throw new NotFoundException('Prospect not found');

        const activeCampaigns = await tx.select({ id: campaigns.id, ownerId: campaigns.ownerId })
          .from(campaigns)
          .where(and(
            eq(campaigns.workspaceId, workspaceId),
            inArray(campaigns.status, ['running', 'scheduled', 'paused', 'waiting_for_quota']),
          ));
        const staleCampaignIds = activeCampaigns
          .filter(c => c.ownerId !== null && c.ownerId !== input.ownerId)
          .map(c => c.id);
        if (staleCampaignIds.length) {
          await tx.update(campaignRecipients)
            .set({ status: 'skipped', errorMessage: 'Ownership transferred' })
            .where(and(
              inArray(campaignRecipients.campaignId, staleCampaignIds),
              inArray(campaignRecipients.leadId, selection),
              inArray(campaignRecipients.status, ['queued', 'needs_review']),
            ));
        }

        const memberships = await tx.select({ id: lists.id, ownerId: lists.ownerId, workspaceId: lists.workspaceId })
          .from(listLeads).innerJoin(lists, eq(lists.id, listLeads.listId))
          .where(inArray(listLeads.leadId, selection));
        const mismatchedListIds = memberships
          .filter(list => list.workspaceId === workspaceId && list.id !== input.listId && list.ownerId !== input.ownerId)
          .map(list => list.id);
        if (mismatchedListIds.length) {
          await tx.delete(listLeads)
            .where(and(inArray(listLeads.listId, mismatchedListIds), inArray(listLeads.leadId, selection)));
        }

        await tx.update(leads).set({ ownerId: input.ownerId, updatedAt: new Date() }).where(scope);
        const changed = prospects.filter(lead => lead.ownerId !== input.ownerId);
        const audit = changed.map(lead =>
          sql`(${workspaceId}, ${actorId}, ${lead.id}, ${lead.ownerId}, ${input.ownerId})`,
        );
        if (audit.length) {
          await tx.execute(sql`
            INSERT INTO ownership_history (workspace_id, actor_id, lead_id, previous_owner_id, owner_id)
            VALUES ${sql.join(audit, sql`, `)}
          `);
          await tx.insert(contactEnrollmentEvents).values(changed.map(lead => ({
            workspaceId,
            leadId: lead.id,
            ownerId: input.ownerId,
            eventType: 'owner_change',
          })));
        }
      }
      if (input.listId) await tx.update(lists).set({ ownerId: input.ownerId }).where(and(
        eq(lists.workspaceId, workspaceId), eq(lists.id, input.listId),
      ));
      return { assigned: selection.length, listId: input.listId ?? null };
    });
  }

  async recordExecutiveExport(member: WorkspaceMember, listId?: string) {
    if (member.role !== 'executive') return;
    if (listId) {
      const [list] = await this.infra.db.select({ id: lists.id }).from(lists).where(and(
        eq(lists.workspaceId, member.workspaceId), eq(lists.ownerId, member.id), eq(lists.id, listId),
      ));
      if (!list) throw new NotFoundException('List not found');
    }
    await this.infra.pool.query(
      'INSERT INTO executive_export_audit (workspace_id, actor_id, list_id) VALUES ($1, $2, $3)',
      [member.workspaceId, member.id, listId ?? null],
    );
  }

  async *exportCsv(workspaceId: string, listId?: string, ownerId?: string, filter?: string, pool: LeadPool = 'bulk') {
    const headers = ['email', 'first_name', 'last_name', 'company', 'website', 'phone'];
    yield headers.join(',') + '\r\n';
    let cursor: string | undefined;
    while (true) {
      const membership = listId ? this.listMembership(workspaceId, listId, ownerId) : undefined;
      const ownerConditions = ownerId ? and(
        eq(leads.ownerId, ownerId), ne(leads.status, 'qualified'),
        exists(this.infra.db.select({ id: users.id }).from(users).where(and(
          eq(users.id, ownerId), eq(users.workspaceId, workspaceId), eq(users.role, 'executive'), isNull(users.disabledAt),
        ))),
      ) : undefined;
      const rows: Array<typeof leads.$inferSelect> = await this.infra.db.select().from(leads)
        .where(and(eq(leads.workspaceId, workspaceId), eq(leads.pool, pool), membership, ownerConditions, filter === 'admin' ? isNull(leads.ownerId) : filter ? eq(leads.ownerId, filter) : undefined, cursor ? gt(leads.id, cursor) : undefined))
        .orderBy(asc(leads.id)).limit(500);
      if (!rows.length) return;
      const cells = rows.map(row => ({
        email: row.email,
        first_name: row.firstName,
        last_name: row.lastName,
        company: row.company,
        website: row.website,
        phone: row.phone,
      }));
      for (const row of cells) {
        for (const key of Object.keys(row) as Array<keyof typeof row>) {
          const value = row[key];
          if (value && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value)) row[key] = "'" + value;
        }
      }
      const encoded = serializeCsvRecords(headers, cells);
      yield encoded.slice(encoded.indexOf('\n') + 1) + '\r\n';
      cursor = rows[rows.length - 1].id;
    }
  }

}

@Controller('leads')
export class LeadsController {
  constructor(private readonly service: LeadsService) {}

  @Get('columns')
  columns(@WorkspaceId() wsId: string) { return this.service.columns(wsId); }
  @Post('columns')
  saveColumns(@WorkspaceId() wsId: string, @Body() body: {columns: string[]}) { return this.service.saveColumns(wsId, body.columns); }

  @Get('owners')
  owners(@WorkspaceMemberParam() member: WorkspaceMember) {
    if (member.role === 'executive') throw new ForbiddenException('Administrator access required');
    return this.service.listOwners(member.workspaceId);
  }

  @Get()
  list(@WorkspaceMemberParam() member: WorkspaceMember, @Query() rawQuery: Record<string, unknown>) {
    const query = parseWithZod(CursorPaginationSchema, rawQuery);
    const listId = parseWithZod(z.string().uuid().optional(), rawQuery.listId);
    const filters = parseWithZod(z.object({
      pool: LeadPoolSchema.optional(),
      unassigned: z.literal('true').optional(),
      status: z.enum(['active', 'unsubscribed', 'bounced']).optional(),
      template: z.string().min(1).max(200).optional(),
      ownerId: z.union([z.string().uuid(), z.literal('admin')]).optional(),
    }), rawQuery);
    return this.service.list(
      member.workspaceId,
      { ...query, ...filters, listId, unassigned: filters.unassigned === 'true', ownerIdFilter: member.selectedExecutiveId ?? filters.ownerId },
      member.role === 'executive' ? member.id : undefined,
    );
  }

  @Post('assign')
  assign(@WorkspaceId() wsId: string, @WorkspaceUserId() actorId: string, @Body() body: unknown) {
    const input = parseWithZod(z.object({
      leadIds: z.array(z.string().uuid()).max(5000).default([]),
      ownerId: z.string().uuid().nullable(),
      listId: z.string().uuid().optional(),
    }).strict().refine(value => value.leadIds.length > 0 || value.listId), body);
    return this.service.assign(wsId, actorId, input);
  }

  @Post()
  create(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    const dto = parseWithZod(CreateLeadSchema, body);
    return this.service.create(member, dto);
  }

  @Patch(':id')
  update(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string, @Body() body: unknown) {
    const dto = parseWithZod(UpdateLeadSchema, body);
    return this.service.update(member, parseWithZod(z.string().uuid(), id), dto);
  }

  @Post('verify')
  verify(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    const dto = parseWithZod(
      z.object({
        pool: LeadPoolSchema.optional(),
        listId: z.string().uuid().optional(),
        leadIds: z.array(z.string().uuid()).max(50).optional(),
        cursor: z.string().uuid().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }).strict(),
      body ?? {},
    );
    return this.service.verifyBatch(member, dto);
  }

  @Delete('bulk')
  bulkDelete(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: { ids: string[] }) {
    return this.service.bulkDelete(member, body.ids ?? []);
  }

  @Post('import/csv')
  importCsv(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    return this.service.enqueueCsvImport(member, parseWithZod(z.object({
      importId: z.string().uuid(),
      checksum: z.string().regex(/^[a-f0-9]{64}$/),
      listIds: z.array(z.string().uuid()).max(50).optional(),
    }).strict(), body));
  }

  @Post('import/csv/preview')
  preview(@WorkspaceMemberParam() member: WorkspaceMember, @Body() body: unknown) {
    const { csvText, pool } = parseWithZod(z.object({ csvText: z.string(), pool: LeadPoolSchema.optional() }).strict(), body);
    return this.service.previewCsv(member, csvText, pool ?? 'bulk');
  }

  @Post('import/csv/upload')
  upload(@WorkspaceMemberParam() member: WorkspaceMember, @Req() request: Request, @Query('pool') pool?: string) {
    if (!request.is(['text/csv', 'application/octet-stream'])) {
      throw new BadRequestException('Send CSV as text/csv');
    }
    const resolvedPool = pool ? parseWithZod(LeadPoolSchema, pool) : 'bulk';
    return this.service.previewCsvStream(member, request.iterator({ destroyOnReturn: false }), resolvedPool);
  }

  @Get('import/csv/:id')
  importStatus(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return this.service.csvImportStatus(member, parseWithZod(z.string().uuid(), id));
  }

  @Get('import/csv/:id/report')
  async importReport(@WorkspaceMemberParam() member: WorkspaceMember, @Param('id') id: string) {
    return new StreamableFile(await this.service.importReport(member, parseWithZod(z.string().uuid(), id)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="mailforge-import-report.csv"',
    });
  }

  @Get('import/template')
  template() {
    const csv = [
      'email,first_name,last_name,company,website,phone,custom.source,custom.industry',
      'alex@example.com,Alex,Rivera,Example Studio,https://example.com,,conference,design',
      'priya@example.org,Priya,Shah,Example Labs,https://example.org,,referral,research',
    ].join('\r\n');
    return new StreamableFile(Buffer.from(csv), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="mailforge-lead-template.csv"',
    });
  }

  @Get('export/csv')
  async exportCsv(@WorkspaceMemberParam() member: WorkspaceMember, @Query('listId') listId?: string, @Query('ownerId') ownerId?: string, @Query('pool') pool?: string) {
    const scope = parseWithZod(z.string().uuid().optional(), listId);
    const resolvedPool = pool ? parseWithZod(LeadPoolSchema, pool) : 'bulk';
    const filter = member.selectedExecutiveId ?? parseWithZod(z.union([z.string().uuid(), z.literal('admin')]).optional(), ownerId);
    await this.service.recordExecutiveExport(member, scope);
    return new StreamableFile(Readable.from(this.service.exportCsv(member.workspaceId, scope, member.role === 'executive' ? member.id : undefined, filter, resolvedPool)), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="mailforge-leads.csv"',
    });
  }

}

@Module({
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
