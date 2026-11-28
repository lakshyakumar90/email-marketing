import { Controller, Get, Module } from '@nestjs/common';
import { InfraModule } from './common/infra.module';
import { AuthModule } from './modules/auth.module';
import { CampaignsModule } from './modules/campaigns.module';
import { LeadsModule } from './modules/leads.module';
import { ListsModule } from './modules/lists.module';
import { SendersWarmupModule } from './modules/senders-warmup.module';
import { SuppressionModule } from './modules/suppression/suppression.module';
import { TemplatesModule } from './modules/templates.module';
import { UniboxAnalyticsModule } from './modules/unibox-analytics.module';
import { WebhooksModule } from './modules/webhooks.module';

@Controller('health')
class HealthController {
  @Get()
  check() {
    return { status: 'ok', service: 'mailforge-api', timestamp: new Date().toISOString() };
  }
}

@Module({
  imports: [
    InfraModule,
    AuthModule,
    LeadsModule,
    ListsModule,
    SendersWarmupModule,
    TemplatesModule,
    CampaignsModule,
    UniboxAnalyticsModule,
    WebhooksModule,
    SuppressionModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
