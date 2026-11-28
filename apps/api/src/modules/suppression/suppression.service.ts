import { Injectable } from '@nestjs/common';
import { suppressionEntries } from '@mailforge/db';
import { and, desc, eq } from 'drizzle-orm';
import { InfraService } from '../../common/infra.module';

@Injectable()
export class SuppressionService {
  constructor(private readonly infra: InfraService) {}

  list(workspaceId: string) {
    return this.infra.db
      .select()
      .from(suppressionEntries)
      .where(eq(suppressionEntries.workspaceId, workspaceId))
      .orderBy(desc(suppressionEntries.createdAt))
      .limit(500);
  }

  async add(workspaceId: string, pattern: string, reason = 'manual') {
    const normalized = pattern.trim().toLowerCase();
    const [entry] = await this.infra.db
      .insert(suppressionEntries)
      .values({ workspaceId, pattern: normalized, reason })
      .onConflictDoNothing()
      .returning();
    return entry ?? { pattern: normalized, alreadyExists: true };
  }

  async remove(workspaceId: string, id: string) {
    await this.infra.db
      .delete(suppressionEntries)
      .where(and(eq(suppressionEntries.workspaceId, workspaceId), eq(suppressionEntries.id, id)));
    return { ok: true };
  }
}
