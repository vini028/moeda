import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { outboxEvents } from './outbox-events.schema';
import { webhookEndpoints } from './webhook-endpoints.schema';

export const WEBHOOK_DELIVERY_STATUSES = [
  'PENDING',
  'DELIVERED',
  'FAILED',
] as const;
export type WebhookDeliveryStatus = (typeof WEBHOOK_DELIVERY_STATUSES)[number];
export const PENDING_DELIVERY_STATUS =
  'PENDING' satisfies WebhookDeliveryStatus;
export const DELIVERED_DELIVERY_STATUS =
  'DELIVERED' satisfies WebhookDeliveryStatus;
export const FAILED_DELIVERY_STATUS = 'FAILED' satisfies WebhookDeliveryStatus;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * One row per (endpoint, event). The unique constraint makes at-least-once
 * dispatch safe: redelivering the same event never creates a second delivery.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'restrict' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'restrict' }),
    status: varchar('status', { length: 16 })
      .$type<WebhookDeliveryStatus>()
      .notNull()
      .default(PENDING_DELIVERY_STATUS),
    attempts: integer('attempts').notNull().default(0),
    lastStatusCode: integer('last_status_code'),
    lastError: varchar('last_error', { length: 2048 }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('webhook_deliveries_endpoint_event_unique').on(
      table.endpointId,
      table.eventId,
    ),
    check(
      'webhook_deliveries_status_check',
      sql`${table.status} in (${sqlStringList(WEBHOOK_DELIVERY_STATUSES)})`,
    ),
    check(
      'webhook_deliveries_attempts_non_negative_check',
      sql`${table.attempts} >= 0`,
    ),
    check(
      'webhook_deliveries_delivered_at_check',
      sql`(${table.status} = 'DELIVERED' and ${table.deliveredAt} is not null) or (${table.status} <> 'DELIVERED' and ${table.deliveredAt} is null)`,
    ),
  ],
);

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
