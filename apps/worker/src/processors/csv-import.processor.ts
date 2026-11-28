import { leads, listLeads } from '@mailforge/db';
import { validateEmailPreSend } from '@mailforge/email-engine';
import { parseCsvRecords, QUEUE_NAMES } from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { sql } from 'drizzle-orm';
import { bullConnection, db } from '../config';

export function createCsvImportWorker() {
  return new Worker(
    QUEUE_NAMES.CSV_IMPORT,
    async (job: Job<{ workspaceId: string; csvText: string; listIds: string[] }>) => {
      const { workspaceId, csvText, listIds } = job.data;
      const { rows } = parseCsvRecords(csvText);
      if (rows.length === 0) return { imported: 0, skipped: 0 };

      const BATCH_SIZE = 5000;
      let imported = 0;
      let skipped = 0;

      for (let start = 0; start < rows.length; start += BATCH_SIZE) {
        const slice = rows.slice(start, start + BATCH_SIZE);
        const batchValues: Array<typeof leads.$inferInsert> = [];

        for (const row of slice) {
          const email = row.email?.trim().toLowerCase();
          if (!email) {
            skipped++;
            continue;
          }
          const check = await validateEmailPreSend(email, { checkMx: false });
          if (!check.safeToSend) {
            skipped++;
            continue;
          }

          const { email: _e, first_name, last_name, company, website, phone, ...rest } = row;
          batchValues.push({
            workspaceId,
            email,
            firstName: first_name || null,
            lastName: last_name || null,
            company: company || null,
            website: website || null,
            phone: phone || null,
            customFields: rest,
          });
        }

        if (batchValues.length === 0) continue;

        const inserted = await db
          .insert(leads)
          .values(batchValues)
          .onConflictDoUpdate({
            target: [leads.workspaceId, leads.email],
            set: {
              firstName: sql`excluded.first_name`,
              lastName: sql`excluded.last_name`,
              company: sql`excluded.company`,
              website: sql`excluded.website`,
              phone: sql`excluded.phone`,
              customFields: sql`excluded.custom_fields`,
              updatedAt: new Date(),
            },
          })
          .returning({ id: leads.id });

        imported += inserted.length;

        if (listIds.length > 0) {
          const memberships = listIds.flatMap((listId) =>
            inserted.map((l) => ({ listId, leadId: l.id })),
          );
          await db.insert(listLeads).values(memberships).onConflictDoNothing();
        }
      }

      return { imported, skipped };
    },
    { connection: bullConnection, concurrency: 2 },
  );
}
