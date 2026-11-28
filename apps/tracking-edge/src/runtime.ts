import type { IncomingMessage } from 'node:http';
import { createDbClient } from '@mailforge/db';
import Redis from 'ioredis';

export const EDGE_ENV = {
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgresql://mailforge:mailforge_secret@localhost:5432/mailforge',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  signingSecret: process.env.JWT_SECRET ?? 'mailforge-tracking-secret',
  port: Number(process.env.TRACKING_PORT ?? 4001),
};

export const TRANSPARENT_1X1_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

const { db } = createDbClient(EDGE_ENV.databaseUrl);
export { db };
export const redis = new Redis(EDGE_ENV.redisUrl, { maxRetriesPerRequest: null });

export function getClientIp(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? '0.0.0.0';
}
