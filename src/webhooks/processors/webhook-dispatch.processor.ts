import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import {
  QUEUE_NAMES,
  WEBHOOK_DISPATCH_JOB,
} from '../../queues/queue.constants';
import { WebhookDispatchHandler } from '../handlers/webhook-dispatch.handler';

@Injectable()
export class WebhookDispatchProcessor implements OnModuleInit {
  constructor(
    private readonly handler: WebhookDispatchHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DISPATCH_JOB,
      (data: Record<string, unknown>, context: JobContext) =>
        this.handler.handle(data, context),
    );
  }
}
