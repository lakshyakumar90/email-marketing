import { createDbClient } from '@mailforge/db';
import { QUEUE_NAMES } from '@mailforge/shared';
import { Queue } from 'bullmq';
import Redis from 'ioredis';

export const WORKER_ENV = {
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgresql://mailforge:mailforge_secret@localhost:5432/mailforge',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  encryptionKey:
    process.env.CREDENTIALS_ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  signingSecret: process.env.JWT_SECRET ?? 'mailforge-tracking-secret',
  defaultTrackingBaseUrl: process.env.DEFAULT_TRACKING_BASE_URL ?? 'http://localhost:4001',
};

const { db, pool } = createDbClient(WORKER_ENV.databaseUrl);
export { db, pool };

export const redis = new Redis(WORKER_ENV.redisUrl, { maxRetriesPerRequest: null });
export const bullConnection = { url: WORKER_ENV.redisUrl };

export const emailSendQueue = new Queue(QUEUE_NAMES.EMAIL_SEND, { connection: bullConnection });
export const warmupTickQueue = new Queue(QUEUE_NAMES.WARMUP_TICK, { connection: bullConnection });
