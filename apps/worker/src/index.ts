import { syncInboxes, inboxQueue } from './inbox-sync';
import { emailSendQueue, pool, redis, warmupTickQueue } from './config';
import { createCampaignDispatchWorker } from './processors/campaign-dispatch.processor';
import { campaignDispatchQueue, startCampaignReconciliation } from './processors/campaign-reconcile.processor';
import { createCsvImportWorker } from './processors/csv-import.processor';
import { createEmailSendWorker } from './processors/email-send.processor';
import { createReplySyncWorker, createWarmupTickWorker } from './processors/warmup-reply.processor';

const workers = [
  createCampaignDispatchWorker(),
  createEmailSendWorker(),
  createCsvImportWorker(),
  createWarmupTickWorker(),
  createReplySyncWorker(),
];

const stopReconciliation = startCampaignReconciliation();
const inboxTimer = setInterval(() => void syncInboxes(), 60000);
async function start() {
  void syncInboxes();
  await warmupTickQueue.add(
    'daily-warmup-increment',
    {},
    { repeat: { pattern: '0 0 * * *' }, jobId: 'daily-warmup-increment' },
  );
  console.log('MailForge Worker Pool active');
}

async function shutdown() {
  clearInterval(inboxTimer);
  await stopReconciliation();
  await Promise.all([
    ...workers.map((w) => w.close()),
    inboxQueue.close(),
    campaignDispatchQueue.close(),
    emailSendQueue.close(),
    warmupTickQueue.close(),
    redis.quit(),
    pool.end(),
  ]);
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start().catch((err) => {
  console.error('Worker startup failed:', err);
  process.exit(1);
});
