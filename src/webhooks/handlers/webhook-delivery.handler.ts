import { Injectable, Logger } from '@nestjs/common';
import {
  DELIVERED_DELIVERY_STATUS,
  FAILED_DELIVERY_STATUS,
  PENDING_DELIVERY_STATUS,
  WebhookDeliveryStatus,
} from '../../db/schema/webhook-deliveries.schema';
import { JobContext } from '../../queues/queue-handler.registry';
import { WebhooksRepository } from '../repository/webhooks.repository';
import { signWebhookPayload } from '../signature';
import {
  SsrfBlockedError,
  WebhookUrlValidator,
} from '../ssrf/webhook-url.validator';
import { WebhookTransport } from '../transport/webhook.transport';

export interface WebhookDeliveryJobData {
  deliveryId: string;
}

/**
 * Delivers one signed webhook. 2xx completes it, 4xx is a permanent failure,
 * 5xx/network errors throw so BullMQ retries with exponential backoff.
 */
@Injectable()
export class WebhookDeliveryHandler {
  private readonly logger = new Logger(WebhookDeliveryHandler.name);

  constructor(
    private readonly repository: WebhooksRepository,
    private readonly validator: WebhookUrlValidator,
    private readonly transport: WebhookTransport,
  ) {}

  async handle(
    data: Record<string, unknown>,
    context: JobContext,
  ): Promise<void> {
    const { deliveryId } = data as unknown as WebhookDeliveryJobData;
    const delivery = await this.repository.findDeliveryById(deliveryId);
    if (!delivery) {
      throw new Error(`Entrega de webhook ${deliveryId} não encontrada`);
    }
    if (delivery.status === DELIVERED_DELIVERY_STATUS) {
      return;
    }

    const attempts = Math.max(delivery.attempts + 1, context.attemptsMade + 1);

    const endpoint = await this.repository.findEndpointById(
      delivery.endpointId,
    );
    if (!endpoint || !endpoint.active) {
      await this.persist(
        delivery.id,
        FAILED_DELIVERY_STATUS,
        attempts,
        null,
        'Endpoint de webhook inativo',
      );
      return;
    }

    const event = await this.repository.findEventById(delivery.eventId);
    if (!event) {
      await this.persist(
        delivery.id,
        FAILED_DELIVERY_STATUS,
        attempts,
        null,
        'Evento de origem não encontrado',
      );
      return;
    }

    let url: URL;
    try {
      url = await this.validator.validate(endpoint.url);
    } catch (error: unknown) {
      await this.persist(
        delivery.id,
        FAILED_DELIVERY_STATUS,
        attempts,
        null,
        error instanceof SsrfBlockedError
          ? error.message
          : 'URL de webhook bloqueada',
      );
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const body = JSON.stringify({
      id: event.id,
      type: event.eventType,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
      createdAt: event.createdAt,
    });
    const headers = {
      'content-type': 'application/json',
      'user-agent': 'moeda-webhooks/1.0',
      'x-moeda-event-type': event.eventType,
      'x-moeda-event-id': event.id,
      'x-moeda-timestamp': timestamp,
      'x-moeda-signature': signWebhookPayload(endpoint.secret, timestamp, body),
    };

    try {
      const response = await this.transport.send(url.toString(), body, headers);

      if (response.statusCode >= 200 && response.statusCode < 300) {
        await this.persist(
          delivery.id,
          DELIVERED_DELIVERY_STATUS,
          attempts,
          response.statusCode,
          null,
        );
        return;
      }

      if (
        response.statusCode >= 400 &&
        response.statusCode < 500 &&
        response.statusCode !== 408 &&
        response.statusCode !== 429
      ) {
        // Permanent: retrying a 4xx (exceto 408/429) would never succeed.
        await this.persist(
          delivery.id,
          FAILED_DELIVERY_STATUS,
          attempts,
          response.statusCode,
          `Resposta permanente ${response.statusCode}`,
        );
        return;
      }

      if (response.statusCode >= 300 && response.statusCode < 400) {
        // Permanent: redirects are never followed, so retrying cannot help.
        await this.persist(
          delivery.id,
          FAILED_DELIVERY_STATUS,
          attempts,
          response.statusCode,
          'Redirecionamento não permitido',
        );
        return;
      }

      await this.persist(
        delivery.id,
        PENDING_DELIVERY_STATUS,
        attempts,
        response.statusCode,
        `Resposta transitória ${response.statusCode}`,
      );
      throw new Error(`Webhook respondeu ${response.statusCode}`);
    } catch (error: unknown) {
      if (error instanceof SsrfBlockedError) {
        throw error;
      }
      const exhausted = attempts >= context.attempts;
      await this.persist(
        delivery.id,
        exhausted ? FAILED_DELIVERY_STATUS : PENDING_DELIVERY_STATUS,
        attempts,
        null,
        error instanceof Error ? error.message : 'Falha na entrega do webhook',
      );
      if (exhausted) {
        this.logger.error(
          `Entrega ${delivery.id} falhou definitivamente após ${attempts} tentativa(s).`,
        );
        return;
      }
      throw error;
    }
  }

  private persist(
    id: string,
    status: WebhookDeliveryStatus,
    attempts: number,
    lastStatusCode: number | null,
    lastError: string | null,
  ): Promise<unknown> {
    return this.repository.updateDelivery(id, {
      status,
      attempts,
      lastStatusCode,
      lastError,
      deliveredAt: status === DELIVERED_DELIVERY_STATUS ? new Date() : null,
    });
  }
}
