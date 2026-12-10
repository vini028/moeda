import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import {
  WebhookDelivery,
  WebhookDeliveryStatus,
  webhookDeliveries,
} from '../../db/schema/webhook-deliveries.schema';
import {
  WebhookEndpoint,
  webhookEndpoints,
} from '../../db/schema/webhook-endpoints.schema';
import { OutboxEvent } from '../../db/schema/outbox-events.schema';
import { outboxEvents } from '../../db/schema/outbox-events.schema';

export interface CreateWebhookEndpointInput {
  url: string;
  secret: string;
  eventTypes: string[];
  createdBy: string;
}

export type PublicWebhookEndpoint = Omit<WebhookEndpoint, 'secret'>;

export interface UpdateWebhookDeliveryInput {
  status: WebhookDeliveryStatus;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  deliveredAt: Date | null;
}

@Injectable()
export class WebhooksRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async createEndpoint(
    input: CreateWebhookEndpointInput,
    executor: DbExecutor = this.db,
  ): Promise<WebhookEndpoint> {
    const [row] = await executor
      .insert(webhookEndpoints)
      .values({
        url: input.url,
        secret: input.secret,
        eventTypes: input.eventTypes,
        createdBy: input.createdBy,
      })
      .returning();

    return row;
  }

  listEndpoints(
    limit: number,
    offset: number,
    executor: DbExecutor = this.db,
  ): Promise<PublicWebhookEndpoint[]> {
    return executor
      .select({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        eventTypes: webhookEndpoints.eventTypes,
        active: webhookEndpoints.active,
        createdBy: webhookEndpoints.createdBy,
        createdAt: webhookEndpoints.createdAt,
        updatedAt: webhookEndpoints.updatedAt,
      })
      .from(webhookEndpoints)
      .orderBy(desc(webhookEndpoints.createdAt), asc(webhookEndpoints.id))
      .limit(limit)
      .offset(offset);
  }

  async findEndpointById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<WebhookEndpoint | null> {
    const [row] = await executor
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, id));

    return row ?? null;
  }

  findActiveEndpointsForEventType(
    eventType: string,
    executor: DbExecutor = this.db,
  ): Promise<WebhookEndpoint[]> {
    return executor
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.active, true),
          sql`${webhookEndpoints.eventTypes} @> ARRAY[${eventType}]::text[]`,
        ),
      )
      .orderBy(asc(webhookEndpoints.id));
  }

  async updateEndpoint(
    id: string,
    input: { active?: boolean; eventTypes?: string[] },
    executor: DbExecutor = this.db,
  ): Promise<PublicWebhookEndpoint | null> {
    const [row] = await executor
      .update(webhookEndpoints)
      .set({
        active: input.active,
        eventTypes: input.eventTypes,
        updatedAt: sql`now()`,
      })
      .where(eq(webhookEndpoints.id, id))
      .returning({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        eventTypes: webhookEndpoints.eventTypes,
        active: webhookEndpoints.active,
        createdBy: webhookEndpoints.createdBy,
        createdAt: webhookEndpoints.createdAt,
        updatedAt: webhookEndpoints.updatedAt,
      });
    return row ?? null;
  }

  async deactivateEndpoint(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<PublicWebhookEndpoint | null> {
    const [row] = await executor
      .update(webhookEndpoints)
      .set({ active: false, updatedAt: sql`now()` })
      .where(eq(webhookEndpoints.id, id))
      .returning({
        id: webhookEndpoints.id,
        url: webhookEndpoints.url,
        eventTypes: webhookEndpoints.eventTypes,
        active: webhookEndpoints.active,
        createdBy: webhookEndpoints.createdBy,
        createdAt: webhookEndpoints.createdAt,
        updatedAt: webhookEndpoints.updatedAt,
      });

    return row ?? null;
  }

  async createDelivery(
    endpointId: string,
    eventId: string,
    executor: DbExecutor = this.db,
  ): Promise<WebhookDelivery | null> {
    const [row] = await executor
      .insert(webhookDeliveries)
      .values({ endpointId, eventId })
      .onConflictDoNothing({
        target: [webhookDeliveries.endpointId, webhookDeliveries.eventId],
      })
      .returning();

    return row ?? null;
  }

  async findDeliveryByEndpointAndEvent(
    endpointId: string,
    eventId: string,
    executor: DbExecutor = this.db,
  ): Promise<WebhookDelivery | null> {
    const [row] = await executor
      .select()
      .from(webhookDeliveries)
      .where(
        and(
          eq(webhookDeliveries.endpointId, endpointId),
          eq(webhookDeliveries.eventId, eventId),
        ),
      );

    return row ?? null;
  }

  async findDeliveryById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<WebhookDelivery | null> {
    const [row] = await executor
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, id));

    return row ?? null;
  }

  async updateDelivery(
    id: string,
    input: UpdateWebhookDeliveryInput,
    executor: DbExecutor = this.db,
  ): Promise<WebhookDelivery | null> {
    const [row] = await executor
      .update(webhookDeliveries)
      .set({
        status: input.status,
        attempts: input.attempts,
        lastStatusCode: input.lastStatusCode,
        lastError: input.lastError?.slice(0, 2048) ?? null,
        deliveredAt: input.deliveredAt,
      })
      .where(eq(webhookDeliveries.id, id))
      .returning();

    return row ?? null;
  }

  listDeliveries(
    limit: number,
    offset: number,
    executor: DbExecutor = this.db,
  ): Promise<WebhookDelivery[]> {
    return executor
      .select()
      .from(webhookDeliveries)
      .orderBy(desc(webhookDeliveries.createdAt), desc(webhookDeliveries.id))
      .limit(limit)
      .offset(offset);
  }

  async findEventById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<OutboxEvent | null> {
    const [row] = await executor
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, id));

    return row ?? null;
  }
}
