import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { QueuesModule } from '../queues/queues.module';
import { UsersModule } from '../users/users.module';
import { WebhookDeliveryHandler } from './handlers/webhook-delivery.handler';
import { WebhookDispatchHandler } from './handlers/webhook-dispatch.handler';
import { WebhookDeliveryProcessor } from './processors/webhook-delivery.processor';
import { WebhookDispatchProcessor } from './processors/webhook-dispatch.processor';
import { WebhooksRepository } from './repository/webhooks.repository';
import {
  DNS_LOOKUP,
  systemDnsLookup,
  WebhookUrlValidator,
} from './ssrf/webhook-url.validator';
import {
  HttpWebhookTransport,
  WebhookTransport,
} from './transport/webhook.transport';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [QueuesModule, NotificationsModule, UsersModule, JwtConfigModule],
  controllers: [WebhooksController],
  providers: [
    WebhooksRepository,
    WebhooksService,
    WebhookUrlValidator,
    { provide: DNS_LOOKUP, useValue: systemDnsLookup },
    { provide: WebhookTransport, useClass: HttpWebhookTransport },
    WebhookDispatchHandler,
    WebhookDeliveryHandler,
    WebhookDispatchProcessor,
    WebhookDeliveryProcessor,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [WebhooksRepository, WebhooksService],
})
export class WebhooksModule {}
