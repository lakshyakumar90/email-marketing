import { Global, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { createDbClient, type Database } from '@mailforge/db';
import { QUEUE_NAMES } from '@mailforge/shared';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { Pool } from 'pg';

@Injectable()
export class InfraService implements OnModuleDestroy {
  public readonly db: Database;
  public readonly pool: Pool;
  public readonly redis: Redis;
  public readonly queues: {
    campaignDispatch: Queue;
    emailSend: Queue;
    csvImport: Queue;
    replySync: Queue;
  };

  constructor() {
    const dbUrl =
      process.env.DATABASE_URL ??
      'postgresql://mailforge:mailforge_secret@localhost:5432/mailforge';
    const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

    const client = createDbClient(dbUrl);
    this.db = client.db;
    this.pool = client.pool;

    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const connection = { url: redisUrl };

    this.queues = {
      campaignDispatch: new Queue(QUEUE_NAMES.CAMPAIGN_DISPATCH, { connection }),
      emailSend: new Queue(QUEUE_NAMES.EMAIL_SEND, { connection }),
      csvImport: new Queue(QUEUE_NAMES.CSV_IMPORT, { connection }),
      replySync: new Queue(QUEUE_NAMES.REPLY_SYNC, { connection }),
    };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.queues.campaignDispatch.close(),
      this.queues.emailSend.close(),
      this.queues.csvImport.close(),
      this.queues.replySync.close(),
      this.redis.quit(),
      this.pool.end(),
    ]);
  }
}

@Global()
@Module({
  providers: [InfraService],
  exports: [InfraService],
})
export class InfraModule {}
