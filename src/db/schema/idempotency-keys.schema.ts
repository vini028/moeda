import { sql } from 'drizzle-orm';
import {
  char,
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
 * Request-level idempotency. The key row is inserted in the SAME transaction as
 * the business operation, so there is no "in progress" state: concurrent
 * requests serialise on the unique (scope, key) constraint and, once the first
 * commits, the others read the stored response. A rollback leaves no row, so a
 * retry simply executes the operation again.
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scope: varchar('scope', { length: 255 }).notNull(),
    key: varchar('key', { length: 255 }).notNull(),
    requestHash: char('request_hash', { length: 64 }).notNull(),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    unique('idempotency_keys_scope_key_unique').on(table.scope, table.key),
    check(
      'idempotency_keys_key_length_check',
      sql`char_length(${table.key}) between 8 and 255`,
    ),
    index('idempotency_keys_expires_at_idx').on(table.expiresAt),
  ],
);
