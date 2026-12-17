import { Injectable } from '@nestjs/common';
import { campaignRecipients, leads, suppressionEntries, trackingEvents } from '@mailforge/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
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
    await this.infra.db.transaction(async (tx) => {
      const [deleted] = await tx
        .delete(suppressionEntries)
        .where(and(eq(suppressionEntries.workspaceId, workspaceId), eq(suppressionEntries.id, id)))
        .returning();
      if (!deleted) return;

      const pattern = deleted.pattern.trim().toLowerCase();
      if (!pattern.startsWith('@')) {
        const updatedLeads = await tx
          .update(leads)
          .set({ status: 'active', updatedAt: new Date() })
          .where(
            and(
              eq(leads.workspaceId, workspaceId),
              sql`lower(${leads.email}) = ${pattern}`,
              inArray(leads.status, ['unsubscribed', 'bounced']),
            ),
          )
          .returning({ id: leads.id });

        if (updatedLeads.length > 0) {
          const leadIds = updatedLeads.map((l) => l.id);
          const restoredRecipients = await tx
            .update(campaignRecipients)
            .set({ status: 'sent' })
            .where(and(inArray(campaignRecipients.leadId, leadIds), eq(campaignRecipients.status, 'unsubscribed')))
            .returning({ id: campaignRecipients.id });

          if (restoredRecipients.length > 0) {
            await tx.delete(trackingEvents).where(
              and(
                eq(trackingEvents.workspaceId, workspaceId),
                eq(trackingEvents.eventType, 'unsubscribe'),
                inArray(
                  trackingEvents.recipientId,
                  restoredRecipients.map((r) => r.id),
                ),
              ),
            );
          }
        }
      }
    });
    return { ok: true };
  }
}
