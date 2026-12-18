import { setTimeout as delay } from 'node:timers/promises';
import { Resolver } from 'node:dns/promises';
import { contactEnrollmentEvents, contactIdentities, leads, listLeads, lists, suppressionEntries, users } from '@mailforge/db';
import { validateEmailPreSend } from '@mailforge/email-engine';
import { normalizeEmailAddress, parseLeadCsv, QUEUE_NAMES } from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { bullConnection, db, pool, redis } from '../config';

export function createCsvImportWorker(
  resolver: Pick<Resolver, 'resolveMx'> = new Resolver({ timeout: 2000, tries: 2 }),
) {
  return new Worker(
    QUEUE_NAMES.CSV_IMPORT,
    async (job: Job<{ workspaceId: string; csvText?: string; importId?: string; checksum?: string; listIds: string[]; pool?: 'bulk' | 'custom' }>) => {
      const { workspaceId, importId, checksum } = job.data;
      let csvText = job.data.csvText;
      let ownerId: string | null = null;
      let leadPool: 'bulk' | 'custom' = job.data.pool === 'custom' ? 'custom' : 'bulk';
      if (importId) {
        const { rows: [staged] } = await pool.query<{ csv_text: string; owner_id: string | null; pool: string | null }>(
          'SELECT csv_text, owner_id, pool FROM csv_imports WHERE id = $1 AND workspace_id = $2 AND checksum = $3 AND expires_at > now()',
          [importId, workspaceId, checksum],
        );
        csvText = staged?.csv_text;
        ownerId = staged?.owner_id ?? null;
        if (staged?.pool === 'custom') leadPool = 'custom';
      }
      if (csvText === undefined) throw new Error('Import preview has expired or changed');
      const listIds = [...new Set(job.data.listIds)];
      const suppressed = new Set((await db.select({ pattern: suppressionEntries.pattern }).from(suppressionEntries)
        .where(eq(suppressionEntries.workspaceId, workspaceId))).map(entry => entry.pattern));
      const domainChecks = new Map<string, string | null>();
      async function domainProblem(domain: string) {
        if (domainChecks.has(domain)) return domainChecks.get(domain) ?? null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const records = await resolver.resolveMx(domain);
            const result = records.some(record => record.exchange && record.exchange !== '.') ? null : 'no_mail_dns';
            domainChecks.set(domain, result);
            return result;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === 'ENOTFOUND' || code === 'ENODATA') {
              domainChecks.set(domain, 'no_mail_dns');
              return 'no_mail_dns';
            }
            if (attempt < 2) await delay(250 * (attempt + 1));
          }
        }
        domainChecks.set(domain, 'dns_pending');
        return 'dns_pending';
      }
      const seen = new Set<string>();
      const legacy = csvText ? parseLeadCsv(csvText) : null;

      const BATCH_SIZE = 500;
      const populatedColumns = new Set<string>();
      let imported = 0;
      let skipped = 0;
      let verificationPending = 0;

      for (let start = 0; ; start += BATCH_SIZE) {
        const slice = legacy ? legacy.slice(start, start + BATCH_SIZE) : (await pool.query<{ fields: Record<string, string> }>(
          'SELECT fields FROM csv_import_staged_rows WHERE import_id = $1 AND row_number > $2 ORDER BY row_number LIMIT $3',
          [importId, start + 1, BATCH_SIZE],
        )).rows.map(row => row.fields);
        if (!slice.length) break;
        const domains = [...new Set(slice.flatMap(row => {
          const email = row.email ? normalizeEmailAddress(row.email) : '';
          const domain = email.match(/^[^\s@]+@([^\s@]+\.[^\s@]+)$/)?.[1];
          return domain && !suppressed.has(email) && !suppressed.has('@' + domain) && !domainChecks.has(domain) ? [domain] : [];
        }))];
        for (let offset = 0; offset < domains.length; offset += 20) {
          await Promise.all(domains.slice(offset, offset + 20).map(domainProblem));
        }
        const candidates = new Map<number, typeof leads.$inferInsert>();
        const reasons = new Map<number, string>();

        for (const [offset, row] of slice.entries()) {
          const rowNumber = start + offset + 2;
          const email = row.email ? normalizeEmailAddress(row.email) : '';
          if (!email) {
            reasons.set(rowNumber, 'missing_email');
            continue;
          }
          if (seen.has(email)) {
            reasons.set(rowNumber, 'duplicate_in_file');
            continue;
          }
          seen.add(email);
          const domain = email.split('@')[1] ?? '';
          if (suppressed.has(email) || suppressed.has('@' + domain)) {
            reasons.set(rowNumber, 'suppressed');
            continue;
          }
          const validation = await validateEmailPreSend(email, { checkMx: false });
          let problem = validation.safeToSend ? await domainProblem(domain) : validation.reason ?? 'invalid_email';
          if (!problem && process.env.NODE_ENV !== 'test') {
            const smtpCheck = await validateEmailPreSend(email, {
              checkMx: true,
              verifySmtp: true,
              smtpTimeoutMs: 2500,
              resolveMxFn: (d) => resolver.resolveMx(d),
            });
            if (!smtpCheck.safeToSend) {
              problem = smtpCheck.reason ?? 'smtp_unconfirmed';
            }
          }
          if (problem) {
            reasons.set(rowNumber, problem);
            continue;
          }

          const { first_name, last_name, company, website, phone, name } = row;
          const customFields = Object.fromEntries(Object.entries(row)
            .filter(([key, value]) => key.startsWith('custom.') && value)
            .map(([key, value]) => [key.slice(7), value]));
          if (name) customFields.full_name = name;
          candidates.set(rowNumber, {
            workspaceId,
            pool: leadPool,
            ownerId,
            email,
            firstName: first_name || null,
            lastName: last_name || null,
            company: company || null,
            website: website || null,
            phone: phone || null,
            customFields,
          });
        }

        const importedCount = await db.transaction(async tx => {
          if (importId) {
            await tx.execute(sql`SELECT id FROM csv_imports WHERE id = ${importId} FOR UPDATE`);
            const prior = await tx.execute<{ row_number: number; reason: string }>(sql`
              SELECT row_number, reason FROM csv_import_rows
              WHERE import_id = ${importId} AND row_number BETWEEN ${start + 2} AND ${start + 1 + slice.length}
            `);
            for (const row of prior.rows) {
              candidates.delete(row.row_number);
              reasons.set(row.row_number, row.reason);
            }
          }
          if (ownerId) {
            const [owner] = await tx.select({ id: users.id }).from(users).where(and(
              eq(users.id, ownerId), eq(users.workspaceId, workspaceId),
              eq(users.role, 'executive'), isNull(users.disabledAt),
            )).for('share');
            if (!owner) throw new Error('Import owner is unavailable');
          }
          if (listIds.length) {
            const eligible = await tx.select({ id: lists.id }).from(lists)
              .where(and(eq(lists.workspaceId, workspaceId), eq(lists.pool, leadPool), inArray(lists.id, listIds),
                ownerId ? eq(lists.ownerId, ownerId) : isNull(lists.ownerId))).for('share');
            if (eligible.length !== listIds.length) throw new Error('Import list is unavailable');
          }
          if (candidates.size) {
            const patterns = [...new Set([...candidates.values()].flatMap(candidate =>
              [candidate.email, '@' + candidate.email.split('@')[1]],
            ))];
            const live = await tx.select({ pattern: suppressionEntries.pattern }).from(suppressionEntries)
              .where(and(eq(suppressionEntries.workspaceId, workspaceId), inArray(suppressionEntries.pattern, patterns)));
            const current = new Set(live.map(entry => entry.pattern));
            for (const [number, candidate] of candidates) {
              if (current.has(candidate.email) || current.has('@' + candidate.email.split('@')[1])) {
                candidates.delete(number);
                reasons.set(number, 'suppressed');
              }
            }
          }

          let inserted: Array<{ id: string; email: string; ownerId: string | null }> = [];
          if (candidates.size) {
            const candidateEmails = [...new Set([...candidates.values()].map(c => c.email))];
            await tx
              .insert(contactIdentities)
              .values(candidateEmails.map(canonicalEmail => ({ canonicalEmail })))
              .onConflictDoNothing({ target: contactIdentities.canonicalEmail });
            const identityRows = await tx
              .select({ id: contactIdentities.id, canonicalEmail: contactIdentities.canonicalEmail })
              .from(contactIdentities)
              .where(inArray(contactIdentities.canonicalEmail, candidateEmails));
            const identityByEmail = new Map(identityRows.map(r => [r.canonicalEmail, r.id]));

            inserted = await tx.insert(leads).values([...candidates.values()].map(c => ({
              ...c,
              identityId: identityByEmail.get(c.email)!,
            })))
              .onConflictDoNothing()
              .returning({ id: leads.id, email: leads.email, ownerId: leads.ownerId });
          }
          if (listIds.length && inserted.length) {
            const memberships = listIds.flatMap(listId => inserted.map(lead => ({ listId, leadId: lead.id })));
            await tx.insert(listLeads).values(memberships).onConflictDoNothing();
          }
          if (inserted.length) {
            await tx.insert(contactEnrollmentEvents).values(inserted.map(lead => ({
              workspaceId,
              leadId: lead.id,
              ownerId: lead.ownerId,
              eventType: 'upsert',
            })));
          }
          const insertedEmails = new Set(inserted.map(lead => lead.email));
          for (const [number, candidate] of candidates) {
            reasons.set(number, insertedEmails.has(candidate.email) ? 'imported' : 'duplicate_existing');
            if (insertedEmails.has(candidate.email)) {
              for (const key of Object.keys(candidate.customFields ?? {})) {
                if (key !== 'full_name') populatedColumns.add(key);
              }
            }
          }
          if (importId && reasons.size) {
            const values = [...reasons].map(([number, reason]) => sql`(${importId}, ${number}, ${reason})`);
            await tx.execute(sql`INSERT INTO csv_import_rows (import_id, row_number, reason)
              VALUES ${sql.join(values, sql`, `)} ON CONFLICT DO NOTHING`);
          }
          return [...reasons.values()].filter(reason => reason === 'imported').length;
        });
        imported += importedCount;
        skipped += slice.length - importedCount;
        verificationPending += [...reasons.values()].filter(reason => reason === 'dns_pending' || reason === 'smtp_unconfirmed').length;
        await job.updateProgress({ processed: imported + skipped }).catch(() => {});
      }

      if (!ownerId && populatedColumns.size) {
        await redis.eval(`
          local raw = redis.call('GET', KEYS[1])
          local fields = raw and cjson.decode(raw) or {}
          local known = {}
          for _, field in ipairs(fields) do known[field] = true end
          for _, field in ipairs(ARGV) do
            if not known[field] then table.insert(fields, field) end
          end
          redis.call('SET', KEYS[1], cjson.encode(fields))
          return 1
        `, 1, `lead-columns:${workspaceId}`, ...populatedColumns);
      }

      return { imported, skipped, verificationPending };
    },
    { connection: bullConnection, concurrency: 2 },
  );
}
