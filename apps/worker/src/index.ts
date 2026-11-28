import { emailSendQueue, pool, redis, warmupTickQueue } from './config';
import { createCampaignDispatchWorker } from './processors/campaign-dispatch.processor';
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

async function start() {
  await warmupTickQueue.add(
    'daily-warmup-increment',
    {},
    { repeat: { pattern: '0 0 * * *' }, jobId: 'daily-warmup-increment' },
  );
  console.log('MailForge Worker Pool active (5 modular BullMQ processors)');
}

async function shutdown() {
  await Promise.all([
    ...workers.map((w) => w.close()),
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
