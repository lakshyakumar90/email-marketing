import { randomUUID } from 'node:crypto';
import {
  campaignRecipients,
  campaigns,
  leads,
  senderAccounts,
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
} from '@mailforge/email-engine';
import { createEmailProvider } from '@mailforge/providers';
import {
  decryptSecret,
  QUEUE_NAMES,
  resolveWarmupDailyCap,
  type ProviderType,
} from '@mailforge/shared';
import { Worker, type Job } from 'bullmq';
import { and, eq, sql } from 'drizzle-orm';
import { bullConnection, db, emailSendQueue, redis, WORKER_ENV } from '../config';

interface PriorityReplyJobData {
  workspaceId: string;
  replyId: string;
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

export function createEmailSendWorker() {
  return new Worker(
    QUEUE_NAMES.EMAIL_SEND,
    async (job: Job<CampaignSendJobData | PriorityReplyJobData>) => {
      // Handle Priority #1 next-day scheduled replies FIRST before regular campaign sends
      if (job.name === 'priority-reply') {
        const data = job.data as PriorityReplyJobData;
        const [sender] = await db
          .select()
          .from(senderAccounts)
          .where(eq(senderAccounts.id, data.senderId));
        if (!sender || !sender.isActive) return;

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

        const today = new Date().toISOString().slice(0, 10);
        const quotaKey = `sender:${sender.id}:sent:${today}`;
        const currentCount = await redis.incr(quotaKey);
        if (currentCount === 1) await redis.expire(quotaKey, 172_800);

        if (currentCount > effectiveCap) {
          await redis.decr(quotaKey);
          const tomorrow = new Date();
          tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
          tomorrow.setUTCHours(0, 5, 0, 0);
          await emailSendQueue.add('priority-reply', data, {
            priority: 1,
            delay: Math.max(60_000, tomorrow.getTime() - Date.now()),
          });
          return;
        }

        const senderDomain = sender.fromEmail.split('@')[1] ?? 'mailforge.local';
        const messageIdHeader = `<mf-reply-${randomUUID().slice(0, 12)}@${senderDomain}>`;
        const rawCreds = JSON.parse(
          decryptSecret(sender.encryptedCredentials, WORKER_ENV.encryptionKey),
        ) as Record<string, unknown>;
        const adapter = createEmailProvider(sender.provider as ProviderType, rawCreds);

        await adapter.send({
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
        return;
      }

      const { workspaceId, campaignId, recipientId } = job.data as CampaignSendJobData;

      const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, campaignId));
      if (!campaign || campaign.status !== 'running') return;

      const [recipient] = await db
        .select()
        .from(campaignRecipients)
        .where(eq(campaignRecipients.id, recipientId));
      if (!recipient || recipient.status !== 'queued' || !recipient.senderId) return;

      const [[lead], [sender], [template]] = await Promise.all([
        db.select().from(leads).where(eq(leads.id, recipient.leadId)),
        db.select().from(senderAccounts).where(eq(senderAccounts.id, recipient.senderId)),
        db.select().from(templates).where(eq(templates.id, campaign.templateId)),
      ]);

      if (!lead || lead.status !== 'active' || !sender || !sender.isActive || !template) return;

      const suppression = await db.select({pattern: suppressionEntries.pattern}).from(suppressionEntries).where(eq(suppressionEntries.workspaceId, workspaceId));
      const address = lead.email.toLowerCase();
      if (suppression.some(entry => [address, `@${address.split('@')[1]}`].includes(entry.pattern.toLowerCase()))) return;

      // Resolve effective daily send cap (custom warmup plan OR sender dailyLimit)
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

      // Verify public tracking reachability before consuming quota or submitting email.
      const trackingUrl = sender.trackingDomain ? `https://${sender.trackingDomain}` : WORKER_ENV.defaultTrackingBaseUrl;
      if (campaign.trackOpens || campaign.trackClicks) {
        const url = new URL(trackingUrl);
        if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Tracked campaigns require a public tracking URL');
        const response = await fetch(`${trackingUrl.replace(/\/$/, '')}/health`, {signal: AbortSignal.timeout(10000)});
        if (!response.ok || (await response.json() as {service?: string}).service !== 'mailforge-tracking-edge') throw new Error('Public tracking endpoint is unavailable; email was not sent');
      }

      // Atomic Redis daily quota check
      const today = new Date().toISOString().slice(0, 10);
      const quotaKey = `sender:${sender.id}:sent:${today}`;
      const currentCount = await redis.incr(quotaKey);
      if (currentCount === 1) await redis.expire(quotaKey, 172_800);

      if (currentCount > effectiveCap) {
        await redis.decr(quotaKey);
        await emailSendQueue.add('send-email-deferred', job.data, {
          priority: 10,
          delay: 6 * 3600 * 1000,
          attempts: 4,
          backoff: { type: 'exponential', delay: 30_000 },
        });
        return;
      }

      // 1. Resolve deterministic spintax -> 2. Populate merge tags
      const spunSubject = resolveSpintax(template.subject, recipient.id);
      const spunBody = resolveSpintax(template.htmlContent, recipient.id);
      const renderedSubject = renderPersonalization(spunSubject, lead, { escapeValues: false });
      const renderedBody = renderPersonalization(spunBody, lead, { escapeValues: true });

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
      const adapter = createEmailProvider(sender.provider as ProviderType, rawCreds);

      const result = await adapter.send({
        fromName: sender.fromName,
        fromEmail: sender.fromEmail,
        replyTo: sender.replyToEmail ?? sender.fromEmail,
        toEmail: lead.email,
        subject: renderedSubject,
        html: trackedHtml,
        messageIdHeader,
        headers: {
          'X-MailForge-Campaign': campaignId,
          ...unsubscribe.headers,
        },
      });

      await db
        .update(campaignRecipients)
        .set({
          status: 'sent',
          messageIdHeader,
          providerMessageId: result.providerMessageId,
          sentAt: result.acceptedAt,
          deliveredAt: result.acceptedAt,
        })
        .where(eq(campaignRecipients.id, recipient.id));

      await db
        .update(campaigns)
        .set({ sentCount: sql`${campaigns.sentCount} + 1` })
        .where(eq(campaigns.id, campaignId));
      await db.execute(sql`UPDATE campaigns c SET status='completed' WHERE c.id=${campaignId} AND c.status='running' AND (SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=c.id) >= c.total_recipients AND NOT EXISTS (SELECT 1 FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.status='queued')`);
    },
    { connection: bullConnection, concurrency: 20 },
  );
}
