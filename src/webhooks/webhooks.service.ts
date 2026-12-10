import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES, WEBHOOK_DELIVER_JOB } from '../queues/queue.constants';
import { QueueProducerService } from '../queues/queue-producer.service';
import {
  FAILED_DELIVERY_STATUS,
  PENDING_DELIVERY_STATUS,
  WebhookDelivery,
} from '../db/schema/webhook-deliveries.schema';
import { WebhookEndpoint } from '../db/schema/webhook-endpoints.schema';
import {
  PublicWebhookEndpoint,
  WebhooksRepository,
} from './repository/webhooks.repository';
import {
  SsrfBlockedError,
  WebhookUrlValidator,
} from './ssrf/webhook-url.validator';

export interface CreateWebhookEndpointInput {
  url: string;
  eventTypes: string[];
}

@Injectable()
export class WebhooksService {
  constructor(
    private readonly repository: WebhooksRepository,
    private readonly validator: WebhookUrlValidator,
    private readonly producer: QueueProducerService,
  ) {}

  /**
   * The plain-text secret is returned ONLY here, at creation time, because the
   * subscriber needs it to verify signatures. Every read route omits it.
   */
  async createEndpoint(
    actorId: string,
    input: CreateWebhookEndpointInput,
  ): Promise<WebhookEndpoint> {
    await this.assertAllowedUrl(input.url);

    return this.repository.createEndpoint({
      url: input.url,
      secret: randomBytes(32).toString('hex'),
      eventTypes: [...new Set(input.eventTypes)],
      createdBy: actorId,
    });
  }

  listEndpoints(
    limit: number,
    offset: number,
  ): Promise<PublicWebhookEndpoint[]> {
    return this.repository.listEndpoints(limit, offset);
  }

  async deactivateEndpoint(id: string): Promise<PublicWebhookEndpoint> {
    const endpoint = await this.repository.deactivateEndpoint(id);
    if (!endpoint) {
      throw new NotFoundException(`Webhook endpoint ${id} não encontrado`);
    }
    return endpoint;
  }

  async updateEndpoint(
    id: string,
    input: { active?: boolean; eventTypes?: string[] },
  ): Promise<PublicWebhookEndpoint> {
    const updated = await this.repository.updateEndpoint(id, input);
    if (!updated)
      throw new NotFoundException(`Webhook endpoint ${id} não encontrado`);
    return updated;
  }

  async retryDelivery(
    id: string,
    idempotencyKey: string,
  ): Promise<WebhookDelivery> {
    const delivery = await this.repository.findDeliveryById(id);
    if (!delivery)
      throw new NotFoundException(`Entrega de webhook ${id} não encontrada`);
    if (delivery.status !== FAILED_DELIVERY_STATUS)
      throw new BadRequestException(
        'Apenas entregas FAILED podem ser reprocessadas',
      );
    const updated = await this.repository.updateDelivery(id, {
      ...delivery,
      status: PENDING_DELIVERY_STATUS,
      lastError: null,
    });
    await this.producer.enqueue(
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DELIVER_JOB,
      { deliveryId: id },
      {
        jobId: deterministicJobId(
          QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
          WEBHOOK_DELIVER_JOB,
          id,
          `manual-${idempotencyKey}`,
        ),
      },
    );
    return updated ?? delivery;
  }

  listDeliveries(limit: number, offset: number): Promise<WebhookDelivery[]> {
    return this.repository.listDeliveries(limit, offset);
  }

  async assertAllowedUrl(url: string): Promise<void> {
    try {
      await this.validator.validate(url);
    } catch (error: unknown) {
      if (error instanceof SsrfBlockedError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
