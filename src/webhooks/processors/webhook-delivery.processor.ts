import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import { QUEUE_NAMES, WEBHOOK_DELIVER_JOB } from '../../queues/queue.constants';
import { WebhookDeliveryHandler } from '../handlers/webhook-delivery.handler';

@Injectable()
export class WebhookDeliveryProcessor implements OnModuleInit {
  constructor(
    private readonly handler: WebhookDeliveryHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DELIVER_JOB,
      (data: Record<string, unknown>, context: JobContext) =>
        this.handler.handle(data, context),
    );
  }
}
