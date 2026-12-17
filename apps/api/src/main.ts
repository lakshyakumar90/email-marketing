import 'reflect-metadata';
import { json } from 'express';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use('/api/v1/webhooks/ses/sns', json({type:['text/plain','application/json'],limit:'512kb'}));
  app.use('/api/v1/campaigns', json({ limit: '16mb' }));
  app.use('/api/v1/leads/import/csv', json({ limit: '32mb' }));
  app.use(json());
  app.setGlobalPrefix('api/v1');
  app.enableCors({
    origin: process.env.WEB_URL ?? 'http://localhost:5173',
    credentials: true,
  });

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  Logger.log(`MailForge API listening on http://localhost:${port}/api/v1`, 'Bootstrap');
}

bootstrap();
