import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Every domain event that can be published to the queue layer. The list is the
 * single source of truth for the database CHECK constraint, the routing map and
 * the webhook subscription validation.
 */
export const OUTBOX_EVENT_TYPES = [
  'mint.completed',
  'burn.completed',
  'transfer.completed',
  'hold.created',
  'hold.released',
  'hold.captured',
  'payout.completed',
  'settlement.failed',
  'reconciliation.failed',
  'user.deletion_requested',
] as const;

export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

export const OUTBOX_EVENT_STATUSES = [
  'PENDING',
  'PUBLISHED',
  'FAILED',
] as const;

export type OutboxEventStatus = (typeof OUTBOX_EVENT_STATUSES)[number];
export const PENDING_OUTBOX_STATUS = 'PENDING' satisfies OutboxEventStatus;
export const PUBLISHED_OUTBOX_STATUS = 'PUBLISHED' satisfies OutboxEventStatus;
export const FAILED_OUTBOX_STATUS = 'FAILED' satisfies OutboxEventStatus;

export const OUTBOX_AGGREGATE_TYPES = [
  'journal_entry',
  'hold',
  'settlement',
  'reconciliation_run',
  'user',
] as const;

export type OutboxAggregateType = (typeof OUTBOX_AGGREGATE_TYPES)[number];

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Transactional outbox: a domain event is inserted in the SAME transaction as
 * the business write that produced it. A relay later publishes it to BullMQ,
 * so a committed business operation can never lose its event and a rolled-back
 * one can never leak an event.
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    eventType: varchar('event_type', { length: 64 })
      .$type<OutboxEventType>()
      .notNull(),
    aggregateType: varchar('aggregate_type', { length: 32 })
      .$type<OutboxAggregateType>()
      .notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    dedupeKey: varchar('dedupe_key', { length: 255 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<OutboxEventStatus>()
      .notNull()
      .default(PENDING_OUTBOX_STATUS),
    attempts: integer('attempts').notNull().default(0),
    availableAt: timestamp('available_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    lastError: varchar('last_error', { length: 2048 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique('outbox_events_event_type_dedupe_key_unique').on(
      table.eventType,
      table.dedupeKey,
    ),
    check(
      'outbox_events_event_type_check',
      sql`${table.eventType} in (${sqlStringList(OUTBOX_EVENT_TYPES)})`,
    ),
    check(
      'outbox_events_aggregate_type_check',
      sql`${table.aggregateType} in (${sqlStringList(OUTBOX_AGGREGATE_TYPES)})`,
    ),
    check(
      'outbox_events_status_check',
      sql`${table.status} in (${sqlStringList(OUTBOX_EVENT_STATUSES)})`,
    ),
    check(
      'outbox_events_attempts_non_negative_check',
      sql`${table.attempts} >= 0`,
    ),
    check(
      'outbox_events_published_at_check',
      sql`(${table.status} = ${sql.raw(`'${PUBLISHED_OUTBOX_STATUS}'`)} and ${table.publishedAt} is not null) or (${table.status} <> ${sql.raw(`'${PUBLISHED_OUTBOX_STATUS}'`)} and ${table.publishedAt} is null)`,
    ),
    index('outbox_events_pending_idx').on(table.status, table.availableAt),
  ],
);

export type OutboxEvent = typeof outboxEvents.$inferSelect;
