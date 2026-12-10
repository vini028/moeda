import { Injectable, Logger } from '@nestjs/common';
import { NotificationsRepository } from '../../notifications/repository/notifications.repository';
import { deterministicJobId } from '../../queues/job-id.util';
import { JobContext } from '../../queues/queue-handler.registry';
import { QUEUE_NAMES, WEBHOOK_DELIVER_JOB } from '../../queues/queue.constants';
import { QueueProducerService } from '../../queues/queue-producer.service';
import { WebhooksRepository } from '../repository/webhooks.repository';

export interface WebhookDispatchJobData {
  eventId: string;
}

/**
 * Fans a committed domain event out to subscribed endpoints and in-app
 * notifications. Every write is guarded by a unique constraint and every job
 * uses a deterministic id, so redelivery is safe.
 */
@Injectable()
export class WebhookDispatchHandler {
  private readonly logger = new Logger(WebhookDispatchHandler.name);

  constructor(
    private readonly repository: WebhooksRepository,
    private readonly notifications: NotificationsRepository,
    private readonly producer: QueueProducerService,
  ) {}

  async handle(
    data: Record<string, unknown>,
    _context: JobContext,
  ): Promise<void> {
    const { eventId } = data as unknown as WebhookDispatchJobData;
    const event = await this.repository.findEventById(eventId);
    if (!event) {
      throw new Error(`Evento de outbox ${eventId} não encontrado`);
    }

    const endpoints = await this.repository.findActiveEndpointsForEventType(
      event.eventType,
    );

    for (const endpoint of endpoints) {
      let delivery = await this.repository.createDelivery(
        endpoint.id,
        event.id,
      );
      if (!delivery) {
        delivery = await this.repository.findDeliveryByEndpointAndEvent(
          endpoint.id,
          event.id,
        );
      }
      if (!delivery) {
        continue;
      }

      await this.producer.enqueue(
        QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
        WEBHOOK_DELIVER_JOB,
        { deliveryId: delivery.id },
        {
          jobId: deterministicJobId(
            QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
            WEBHOOK_DELIVER_JOB,
            delivery.id,
            delivery.id,
          ),
        },
      );
    }

    const userIds = this.notificationTargets(event.payload);
    for (const userId of userIds) {
      await this.notifications.insert({
        userId,
        type: event.eventType,
        payload: {
          ...event.payload,
          eventId: event.id,
          eventType: event.eventType,
        },
      });
    }

    this.logger.debug(
      `Evento ${event.eventType} distribuído para ${endpoints.length} endpoint(s) e ${userIds.length} usuário(s).`,
    );
  }

  private notificationTargets(payload: Record<string, unknown>): string[] {
    const candidates = [
      payload.userId,
      payload.sourceUserId,
      payload.targetUserId,
    ];
    const unique = new Set<string>();
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.length > 0) {
        unique.add(candidate);
      }
    }
    return [...unique];
  }
}
