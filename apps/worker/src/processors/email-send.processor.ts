import { redis as mailboxRedis } from '../config';
import { literalBody } from '../literal';
import { randomUUID } from 'node:crypto';
import {
  campaignRecipients,
  finishMailboxSend,
  reserveMailboxSend,
  releaseMailboxSend,
  setMailboxCooldown,
  campaigns,
  leads,
  senderAccounts,
  executiveGrant,
  executiveReplyScope,
  replies,
  suppressionEntries,
  templates,
  warmupPlans,
} from '@mailforge/db';
import {
  buildRfc8058Unsubscribe,
  injectTracking,
  injectUnsubscribeFooter,
  renderPersonalization,
  resolveSpintax,
  validateEmailPreSend,
} from '@mailforge/email-engine';
import { createEmailProvider, SmtpRejectionError } from '@mailforge/providers';
import {
  decryptSecret,
  QUEUE_NAMES,
  resolveWarmupDailyCap,
  type ProviderType,
} from '@mailforge/shared';
import { DelayedError, UnrecoverableError, Worker, type Job } from 'bullmq';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { bullConnection, db, WORKER_ENV } from '../config';

interface PriorityReplyJobData {
  workspaceId: string;
  replyId: string;
  ownerId?: string;
  outboundId?: string;
  senderId: string;
  toEmail: string;
  subject: string;
  bodyHtml: string;
  inReplyTo?: string;
}

interface CampaignSendJobData {
  workspaceId: string;
  campaignId: string;
  recipientId: string;
}

export function createEmailSendWorker(providerFactory = createEmailProvider) {
  const worker = new Worker(
    QUEUE_NAMES.EMAIL_SEND,
    async (job: Job<CampaignSendJobData | PriorityReplyJobData>, token) => {
      // Handle Priority #1 next-day scheduled replies FIRST before regular campaign sends
      if (job.name === 'priority-reply') {
        const data = job.data as PriorityReplyJobData;
        if (data.ownerId) {
          const [allowed] = await db.select({ id: replies.id }).from(replies).where(and(
            eq(replies.id, data.replyId), eq(replies.workspaceId, data.workspaceId), eq(replies.senderId, data.senderId),
            eq(replies.fromEmail, data.toEmail), executiveReplyScope(data.workspaceId, data.ownerId),
            executiveGrant(data.workspaceId, data.ownerId, 'sender', replies.senderId),
          ));
          if (!allowed) return;
        }
        const [sender] = await db
          .select()
          .from(senderAccounts)
          .where(and(eq(senderAccounts.id, data.senderId), eq(senderAccounts.workspaceId, data.workspaceId)));
        if (!sender || !sender.isActive) return;

        const address = data.toEmail.trim().toLowerCase();
        const [suppressed] = await db.select({ id: suppressionEntries.id }).from(suppressionEntries)
          .where(and(
            eq(suppressionEntries.workspaceId, data.workspaceId),
            inArray(suppressionEntries.pattern, [address, `@${address.split('@')[1]}`]),
          )).limit(1);
        if (suppressed) return;

        let effectiveCap = sender.dailyLimit;
        if (sender.warmupEnabled && sender.warmupPlanId) {
          const [plan] = await db
            .select()
            .from(warmupPlans)
            .where(eq(warmupPlans.id, sender.warmupPlanId));
          if (plan) {
            effectiveCap = Math.min(effectiveCap, resolveWarmupDailyCap(plan, sender.warmupDay));
          }
        }

        const senderDomain = sender.fromEmail.split('@')[1] ?? 'mailforge.local';
        const messageIdHeader = `<mf-reply-${randomUUID().slice(0, 12)}@${senderDomain}>`;
        const rawCreds = JSON.parse(
          decryptSecret(sender.encryptedCredentials, WORKER_ENV.encryptionKey),
        ) as Record<string, unknown>;
        const adapter = providerFactory(sender.provider as ProviderType, rawCreds);

        const outboundId = data.outboundId ?? `reply-job-${job.id}`;
        const reservation = await reserveMailboxSend(db, sender.id, outboundId, effectiveCap);
        if (reservation.state === 'waiting') {
          await job.moveToDelayed(Math.max(Date.now() + 1000, reservation.nextSendAt.getTime()), token);
          throw new DelayedError();
        }
        if (reservation.state !== 'reserved') return;
        try {
          const result = await adapter.send({
          fromName: sender.fromName,
          fromEmail: sender.fromEmail,
          replyTo: sender.replyToEmail ?? sender.fromEmail,
          toEmail: data.toEmail,
          subject: data.subject,
          html: data.bodyHtml,
          messageIdHeader,
          inReplyTo: data.inReplyTo,
          references: data.inReplyTo ? [data.inReplyTo] : undefined,
        });
          await finishMailboxSend(db, outboundId, result.acceptedAt);
        } catch (error) {
          if (error instanceof SmtpRejectionError) {
            await releaseMailboxSend(db, outboundId);
            if (error.retryable) throw error;
            throw new UnrecoverableError(error.message);
          }
          await finishMailboxSend(db, outboundId);
        }
        return;
      }

      const { workspaceId, campaignId, recipientId } = job.data as CampaignSendJobData;

      const [campaign] = await db.select().from(campaigns).where(and(eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId)));
      if (!campaign) return;
      if (campaign.status === 'paused') {
        await job.moveToDelayed(Date.now() + 60_000, token);
        throw new DelayedError();
      }
      if (campaign.status !== 'running') return;

      const [recipient] = await db
        .select()
        .from(campaignRecipients)
        .where(and(eq(campaignRecipients.id, recipientId), eq(campaignRecipients.campaignId, campaignId)));
      if (!recipient || recipient.status !== 'queued') return;

      const [[lead], availableSenders, [template]] = await Promise.all([
        db.select().from(leads).where(and(eq(leads.id, recipient.leadId), eq(leads.workspaceId, workspaceId))),
        db.select().from(senderAccounts).where(and(
          eq(senderAccounts.workspaceId, workspaceId),
          inArray(senderAccounts.id, campaign.senderIds),
          campaign.followParent && recipient.senderId ? eq(senderAccounts.id,recipient.senderId) : undefined,
          eq(senderAccounts.isActive, true),
          campaign.ownerId ? executiveGrant(workspaceId, campaign.ownerId, 'sender', senderAccounts.id) : undefined,
        )),
        campaign.templateId === null ? [] : db.select().from(templates).where(and(eq(templates.id, campaign.templateId), eq(templates.workspaceId, workspaceId), campaign.ownerId ? executiveGrant(workspaceId, campaign.ownerId, 'template', templates.id) : undefined)),
      ]);

      if (!lead || lead.status !== 'active' || (campaign.ownerId && lead.ownerId !== campaign.ownerId)) {
        await db.update(campaignRecipients).set({ status: 'skipped', errorMessage: 'Prospect is unavailable' })
          .where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, 'queued')));
        return;
      }
      const custom = campaign.templateId === null ? (await db.execute<{subject:string;body:string}>(sql`
        SELECT subject,body FROM campaign_messages WHERE campaign_id=${campaign.id} AND email=lower(${lead.email})
      `)).rows[0] : undefined;
      if (!campaign.templateId && !custom) {
        await db.update(campaignRecipients).set({status:'skipped',errorMessage:'No matching custom message'})
          .where(and(eq(campaignRecipients.id,recipient.id),eq(campaignRecipients.status,'queued')));
        return;
      }
      if (!template && !custom) {
        await db.update(campaignRecipients).set({ waitReason: 'template_unavailable', nextAttemptAt: new Date(Date.now() + 60_000) })
          .where(eq(campaignRecipients.id, recipient.id));
        return;
      }
      let thread: string | undefined;
      if (campaign.followParent) {
        const parent = await db.execute<{header:string}>(sql`
          SELECT r.message_id_header AS header FROM campaign_recipients r
          JOIN campaigns p ON p.id=r.campaign_id
          JOIN campaign_messages m ON m.campaign_id=${campaignId} AND m.email=lower(${lead.email})
          WHERE p.id=${campaign.followParent} AND p.workspace_id=${workspaceId} AND p.status='completed'
            AND r.lead_id=${lead.id} AND r.sender_id=${recipient.senderId}
            AND r.status IN ('sent','delivered','opened','clicked')
            AND NOT EXISTS(SELECT 1 FROM replies WHERE workspace_id=${workspaceId} AND lead_id=${lead.id})
            AND (NOT coalesce(m.required_open,false) OR EXISTS(SELECT 1 FROM tracking_events t WHERE t.recipient_id=r.id
              AND t.event_type='open' AND t.classification='human'))
        `);
        thread=parent.rows[0]?.header;
        if (!thread) {
          await db.update(campaignRecipients).set({status:'skipped',errorMessage:'Follow-up condition no longer met'})
            .where(and(eq(campaignRecipients.id,recipient.id),eq(campaignRecipients.status,'queued')));
          return;
        }
        const synced = await mailboxRedis.get('sync-healthy:'+recipient.senderId);
        const account = availableSenders[0];
        if (!account || (account.provider!=='ses' && account.replyToEmail && account.replyToEmail!==account.fromEmail) ||
            !(synced && Date.parse(synced)>Date.now()-120000)) {
          await db.update(campaignRecipients).set({waitReason:'sender_unavailable',nextAttemptAt:new Date(Date.now()+120000)})
            .where(eq(campaignRecipients.id,recipient.id));
          return;
        }
      }
      if (!availableSenders.length) {
        await db.update(campaignRecipients).set({ waitReason: 'sender_unavailable', nextAttemptAt: new Date(Date.now() + 60_000) })
          .where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, 'queued')));
        if (campaign.dispatchCompletedAt) return;
        await job.moveToDelayed(Date.now() + 60_000, token);
        throw new DelayedError();
      }

      const suppression = await db.select({pattern: suppressionEntries.pattern}).from(suppressionEntries).where(eq(suppressionEntries.workspaceId, workspaceId));
      const address = lead.email.toLowerCase();
      if (suppression.some(entry => [address, `@${address.split('@')[1]}`].includes(entry.pattern.toLowerCase()))) {
        await db.update(campaignRecipients).set({ status: 'skipped', errorMessage: 'Recipient suppressed' })
          .where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, 'queued')));
        return;
      }

      const verifyCacheKey = `verify:v3:${process.env.MAILFORGE_VERIFICATION_MODE === 'mx' ? 'mx' : 'smtp'}:${address}`;
      let verification: { safeToSend: boolean; reason: string | null } | null = null;
      try {
        const cached = await mailboxRedis.get(verifyCacheKey);
        if (cached) verification = JSON.parse(cached) as { safeToSend: boolean; reason: string | null };
      } catch {
        // Ignore Redis cache read errors and run live verification
      }
      if (!verification) {
        const report = await validateEmailPreSend(address, { checkMx: true, verifySmtp: true });
        verification = { safeToSend: report.safeToSend, reason: report.reason };
        try {
          const ttl = report.safeToSend ? 900 : 60;
          await mailboxRedis.set(verifyCacheKey, JSON.stringify(verification), 'EX', ttl);
        } catch {
          // Ignore Redis cache write errors
        }
      }
      if (!verification.safeToSend) {
        const reason = verification.reason ?? 'invalid_email';
        const permanentReasons = new Set([
          'invalid_syntax',
          'disposable_domain',
          'missing_mx_record',
          'mailbox_not_found',
        ]);
        await db.transaction(async tx => {
          await tx.update(campaignRecipients)
            .set({ status: 'skipped', errorMessage: `Verification failed: ${reason}` })
            .where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, 'queued')));
          if (permanentReasons.has(reason)) {
            await tx.update(leads)
              .set({ status: 'bounced', updatedAt: new Date() })
              .where(and(eq(leads.id, lead.id), eq(leads.workspaceId, workspaceId)));
            await tx.insert(suppressionEntries).values({
              workspaceId,
              pattern: address,
              reason: 'hard_bounce',
            }).onConflictDoNothing();
          }
        });
        return;
      }

      const outboundId = `campaign-${recipient.id}`;
      const nowMs = Date.now();
      const senderIdList = sql.join(availableSenders.map(s => sql`${s.id}::uuid`), sql`, `);
      const usageRows = await db.execute<{ id: string; used: number; earliest_slot: Date | null }>(sql`
        SELECT s.id,
               count(l.outbound_id)::int AS used,
               min(coalesce(l.accepted_at, l.reserved_at) + interval '24 hours') AS earliest_slot
        FROM sender_accounts s
        LEFT JOIN sender_accounts s2
          ON s2.workspace_id = s.workspace_id
         AND coalesce(s2.physical_mailbox_key, trim(lower(s2.from_email))) = coalesce(s.physical_mailbox_key, trim(lower(s.from_email)))
        LEFT JOIN mailbox_send_ledger l
          ON l.sender_id = s2.id
         AND coalesce(l.accepted_at, l.reserved_at) > now() - interval '24 hours'
        WHERE s.id IN (${senderIdList})
        GROUP BY s.id
      `);
      const usageById = new Map(usageRows.rows.map(r => [r.id, r]));

      const warmupCaps = new Map<string, number>();
      const planIds = [...new Set(availableSenders.filter(s => s.warmupEnabled && s.warmupPlanId).map(s => s.warmupPlanId!))];
      const plans = planIds.length
        ? await db.select().from(warmupPlans).where(inArray(warmupPlans.id, planIds))
        : [];
      const planById = new Map(plans.map(p => [p.id, p]));
      for (const s of availableSenders) {
        let cap = s.dailyLimit;
        const plan = s.warmupEnabled && s.warmupPlanId ? planById.get(s.warmupPlanId) : undefined;
        if (plan) cap = Math.min(cap, resolveWarmupDailyCap(plan, s.warmupDay));
        warmupCaps.set(s.id, cap);
      }

      let nextSlot = Infinity;
      const eligibleSenders = availableSenders.filter(s => {
        if (s.cooldownUntil && s.cooldownUntil.getTime() > nowMs) {
          nextSlot = Math.min(nextSlot, s.cooldownUntil.getTime());
          return false;
        }
        const usage = usageById.get(s.id);
        const cap = warmupCaps.get(s.id) ?? s.dailyLimit;
        if (usage && usage.used >= cap) {
          if (usage.earliest_slot) nextSlot = Math.min(nextSlot, new Date(usage.earliest_slot).getTime());
          return false;
        }
        return true;
      }).sort((a, b) => {
        const aUsed = usageById.get(a.id)?.used ?? 0;
        const bUsed = usageById.get(b.id)?.used ?? 0;
        if (aUsed !== bUsed) return aUsed - bUsed;
        return (a.lastUsedAt?.getTime() ?? 0) - (b.lastUsedAt?.getTime() ?? 0);
      });

      let sender: (typeof availableSenders)[number] | undefined;
      for (const candidate of eligibleSenders) {
        const cap = warmupCaps.get(candidate.id) ?? candidate.dailyLimit;
        const reservation = await reserveMailboxSend(db, candidate.id, outboundId, cap);
        if (reservation.state === 'duplicate') return;
        if (reservation.state === 'waiting') nextSlot = Math.min(nextSlot, reservation.nextSendAt.getTime());
        if (reservation.state === 'reserved') {
          sender = candidate;
          break;
        }
      }

      if (!sender) {
        if (Number.isFinite(nextSlot)) {
          const wakeAt = new Date(nextSlot);
          await db.update(campaignRecipients).set({ waitReason: 'mailbox_quota', nextAttemptAt: wakeAt })
            .where(and(eq(campaignRecipients.id, recipient.id), eq(campaignRecipients.status, 'queued')));
          await db.update(campaigns).set({ nextReconcileAt: wakeAt })
            .where(and(eq(campaigns.id, campaignId), sql`(${campaigns.nextReconcileAt} IS NULL OR ${campaigns.nextReconcileAt} < ${wakeAt})`));
          if (campaign.dispatchCompletedAt) return;
          await job.moveToDelayed(Math.max(Date.now() + 1000, nextSlot), token);
          throw new DelayedError();
        }
        return;
      }

      let submitted = false;
      try {
        // Verify public tracking reachability before submitting email.
        const trackingUrl = sender.trackingDomain ? `https://${sender.trackingDomain}` : WORKER_ENV.defaultTrackingBaseUrl;
        if (campaign.trackOpens || campaign.trackClicks) {
          const url = new URL(trackingUrl);
          if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Tracked campaigns require a public tracking URL');
          const response = await fetch(`${trackingUrl.replace(/\/$/, '')}/health`, {signal: AbortSignal.timeout(10000)});
          if (!response.ok || (await response.json() as {service?: string}).service !== 'mailforge-tracking-edge') throw new Error('Public tracking endpoint is unavailable; email was not sent');
        }

        // 1. Resolve deterministic spintax -> 2. Populate merge tags
        const renderedSubject = custom ? custom.subject : renderPersonalization(resolveSpintax(template!.subject, recipient.id), lead, { escapeValues: false });
        const renderedBody = custom ? literalBody(custom.body) : renderPersonalization(resolveSpintax(template!.htmlContent, recipient.id), lead, { escapeValues: true });

        const trackingBaseUrl = sender.trackingDomain
          ? `https://${sender.trackingDomain}`
          : WORKER_ENV.defaultTrackingBaseUrl;

        // 3. Generate RFC 8058 One-Click Unsubscribe headers + inject visible bottom unsubscribe button
        const unsubscribe = buildRfc8058Unsubscribe({
          trackingBaseUrl,
          signingSecret: WORKER_ENV.signingSecret,
          recipientId: recipient.id,
          campaignId,
          workspaceId,
          leadEmail: lead.email,
        });

        const bodyWithUnsubscribe = injectUnsubscribeFooter(renderedBody, unsubscribe.unsubscribeUrl);

        // 4. Inject open pixel, click redirects & honeypot trap (leaves unsubscribe link untouched)
        const trackedHtml = injectTracking(bodyWithUnsubscribe, {
          trackingBaseUrl,
          signingSecret: WORKER_ENV.signingSecret,
          recipientId: recipient.id,
          campaignId,
          workspaceId,
          trackOpens: campaign.trackOpens,
          trackClicks: campaign.trackClicks,
          enableHoneypot: campaign.enableHoneypot,
        });

        const senderDomain = sender.fromEmail.split('@')[1] ?? 'mailforge.local';
        const messageIdHeader = `<mf-${recipient.id}-${randomUUID().slice(0, 8)}@${senderDomain}>`;

        const rawCreds = JSON.parse(
          decryptSecret(sender.encryptedCredentials, WORKER_ENV.encryptionKey),
        ) as Record<string, unknown>;
        const adapter = providerFactory(sender.provider as ProviderType, rawCreds);

        const [eligible] = await db.update(campaignRecipients).set({ messageIdHeader, senderId: sender.id, waitReason: null, nextAttemptAt: null })
          .where(and(
            eq(campaignRecipients.id, recipient.id),
            eq(campaignRecipients.status, 'queued'),
            campaign.followParent ? sql`EXISTS(SELECT 1 FROM campaign_messages WHERE campaign_id=${campaignId} AND email=lower(${lead.email}) AND body=${custom?.body ?? ''})` : undefined,
            campaign.followParent ? sql`NOT EXISTS(SELECT 1 FROM replies WHERE workspace_id=${workspaceId} AND lead_id=${lead.id})` : undefined,
            sql`EXISTS (SELECT 1 FROM campaigns WHERE id = ${campaignId} AND status = 'running')`,
            sql`EXISTS (SELECT 1 FROM leads WHERE id = ${lead.id} AND status = 'active'
              AND (${campaign.ownerId}::uuid IS NULL OR owner_id = ${campaign.ownerId}::uuid))`,
            campaign.ownerId ? executiveGrant(workspaceId, campaign.ownerId, 'sender', sender.id) : undefined,
            campaign.ownerId && campaign.templateId ? executiveGrant(workspaceId, campaign.ownerId, 'template', campaign.templateId) : undefined,
            sql`NOT EXISTS (
              SELECT 1 FROM suppression_entries
              WHERE workspace_id = ${workspaceId}
                AND pattern IN (${address}, ${'@' + address.split('@')[1]})
            )`,
          )).returning({ id: campaignRecipients.id });
        if (!eligible) {
          await releaseMailboxSend(db, outboundId);
          return;
        }

        // Serialize actual submissions even when imports overlap or paused jobs resume together.
        const slot = await db.execute(sql`
          UPDATE campaigns SET last_submission_at = clock_timestamp()
          WHERE id = ${campaignId} AND status = 'running'
            AND (last_submission_at IS NULL OR
              last_submission_at + greatest(5,min_delay_seconds) * interval '1 second' <= clock_timestamp())
          RETURNING id
        `);
        if (!slot.rows.length) {
          await releaseMailboxSend(db, outboundId);
          return; // still queued in Postgres for the next reconciliation
        }

        let result: Awaited<ReturnType<typeof adapter.send>>;
        try {
          submitted = true;
          result = await adapter.send({
            fromName: sender.fromName,
            fromEmail: sender.fromEmail,
            replyTo: sender.replyToEmail ?? sender.fromEmail,
            toEmail: lead.email,
            subject: renderedSubject,
            inReplyTo: thread, references: thread ? [thread] : undefined,
            html: trackedHtml,
            messageIdHeader,
            headers: {
              'X-MailForge-Campaign': campaignId,
              ...unsubscribe.headers,
            },
          });
        } catch (error) {
          if (error instanceof SmtpRejectionError) {
            // SMTP explicitly refused the transaction. Release the slot and persist any retry.
            const retryCount = recipient.smtpRetryCount + 1;
            const retry = error.retryable && retryCount < 4;
            const retryAt = retry ? new Date(Date.now() + 15_000 * 2 ** (retryCount - 1)) : null;
            await db.transaction(async tx => {
              await releaseMailboxSend(tx, outboundId);
              if (error.mailboxNotFound) {
                await tx.update(campaignRecipients)
                  .set({ status: 'bounced', errorMessage: 'SMTP 5.1.1 recipient mailbox not found' })
                  .where(eq(campaignRecipients.id, recipient.id));
                await tx.update(campaigns).set({ bounceCount: sql`${campaigns.bounceCount} + 1` })
                  .where(eq(campaigns.id, campaignId));
                await tx.update(leads).set({ status: 'bounced', updatedAt: new Date() })
                  .where(and(eq(leads.id, lead.id), eq(leads.workspaceId, workspaceId), eq(leads.email, lead.email)));
                await tx.insert(suppressionEntries).values({
                  workspaceId, pattern: address, reason: 'hard_bounce',
                }).onConflictDoNothing();
                return;
              }
              if (error.cooldownMs || error.retryable) {
                await setMailboxCooldown(tx, sender.id, new Date(Date.now() + (error.cooldownMs || 30_000)));
              }
              await tx.update(campaignRecipients).set({
                smtpRetryCount: retryCount,
                status: retry ? 'queued' : 'failed',
                waitReason: retry ? 'smtp_retry' : null,
                nextAttemptAt: retryAt,
                errorMessage: error.message,
              }).where(eq(campaignRecipients.id, recipient.id));
            });
            if (retryAt && !campaign.dispatchCompletedAt) {
              await job.moveToDelayed(retryAt.getTime(), token);
              throw new DelayedError();
            }
            return;
          }
          await db.transaction(async tx => {
            await finishMailboxSend(tx, outboundId);
            await tx.update(campaignRecipients)
              .set({ status: 'needs_review', errorMessage: 'Provider acceptance could not be confirmed' })
              .where(eq(campaignRecipients.id, recipient.id));
          });
          return;
        }

        await db.transaction(async tx => {
          await finishMailboxSend(tx, outboundId, result.acceptedAt);
          await tx
            .update(campaignRecipients)
            .set({
              status: 'sent',
              messageIdHeader,
              providerMessageId: result.providerMessageId,
              sentAt: result.acceptedAt,
              deliveredAt: result.acceptedAt,
            })
            .where(eq(campaignRecipients.id, recipient.id));

          await tx
            .update(campaigns)
            .set({ sentCount: sql`${campaigns.sentCount} + 1` })
            .where(and(eq(campaigns.id, campaignId), eq(campaigns.workspaceId, workspaceId)));
        });
      } catch (error) {
        if (!submitted) await releaseMailboxSend(db, outboundId);
        throw error;
      }

    },
    { connection: bullConnection, concurrency: 20 },
  );
  worker.on('failed', (job) => {
    if (!job || job.name === 'priority-reply' || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    const data = job.data as CampaignSendJobData;
    void db.update(campaignRecipients).set({
      status: 'failed', errorMessage: 'Pre-submission retries exhausted',
    }).where(and(
      eq(campaignRecipients.id, data.recipientId),
      eq(campaignRecipients.campaignId, data.campaignId),
      eq(campaignRecipients.status, 'queued'),
      sql`NOT EXISTS (SELECT 1 FROM mailbox_send_ledger m WHERE m.outbound_id = 'campaign-' || ${data.recipientId})`,
    )).catch(error => worker.emit('error', error as Error));
  });
  return worker;
}
