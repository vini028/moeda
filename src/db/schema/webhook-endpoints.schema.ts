import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { OUTBOX_EVENT_TYPES } from './outbox-events.schema';
import { users } from './users.schema';

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Webhook subscriptions. `secret` is stored in plain text because it must be
 * used to sign every outgoing request (HMAC needs the original secret); it is
 * only ever returned by POST /webhooks/endpoints, never by any read route.
 */
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    url: varchar('url', { length: 2048 }).notNull(),
    secret: varchar('secret', { length: 255 }).notNull(),
    eventTypes: text('event_types').array().notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      'webhook_endpoints_event_types_check',
      sql`${table.eventTypes} <@ ARRAY[${sqlStringList(OUTBOX_EVENT_TYPES)}]::text[]`,
    ),
    check(
      'webhook_endpoints_event_types_non_empty_check',
      sql`array_length(${table.eventTypes}, 1) >= 1`,
    ),
    check('webhook_endpoints_url_check', sql`${table.url} ~* '^https?://'`),
  ],
);

export type WebhookEndpoint = typeof webhookEndpoints.$inferSelect;
