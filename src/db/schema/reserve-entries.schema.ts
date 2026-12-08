import { sql } from 'drizzle-orm';
import {
  check,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { reserves } from './reserves.schema';
import { users } from './users.schema';

export const RESERVE_ENTRY_TYPES = ['deposit', 'withdrawal'] as const;
export type ReserveEntryType = (typeof RESERVE_ENTRY_TYPES)[number];
export const RESERVE_DEPOSIT_TYPE = 'deposit' satisfies ReserveEntryType;
export const RESERVE_WITHDRAWAL_TYPE = 'withdrawal' satisfies ReserveEntryType;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Immutable bank-backed reserve movements. Trigger-protected against UPDATE,
 * DELETE and TRUNCATE in `prevent_ledger_mutation`.
 */
export const reserveEntries = pgTable(
  'reserve_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    currency: varchar('currency', { length: 16 })
      .notNull()
      .references(() => reserves.currency, { onDelete: 'restrict' }),
    type: varchar('type', { length: 16 })
      .$type<ReserveEntryType>()
      .notNull(),
    amount: numeric('amount', { precision: 36, scale: 8 }).notNull(),
    reference: varchar('reference', { length: 255 }),
    description: varchar('description', { length: 255 }).notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    idempotencyKey: varchar('idempotency_key', { length: 255 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'reserve_entries_type_check',
      sql`${table.type} in (${sqlStringList(RESERVE_ENTRY_TYPES)})`,
    ),
    check('reserve_entries_amount_positive_check', sql`${table.amount} > 0`),
  ],
);
