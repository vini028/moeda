import { sql } from 'drizzle-orm';
import { check, numeric, pgTable, timestamp, varchar } from 'drizzle-orm/pg-core';

/**
 * Aggregate, lockable backing balance per currency. The balance is always the
 * sum of the immutable `reserve_entries` (deposits minus withdrawals) and is
 * updated only inside the same transaction that appends an entry.
 */
export const reserves = pgTable(
  'reserves',
  {
    currency: varchar('currency', { length: 16 }).primaryKey(),
    balance: numeric('balance', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      'reserves_currency_check',
      sql`${table.currency} ~ '^[A-Z0-9]{2,16}$'`,
    ),
    check('reserves_balance_non_negative_check', sql`${table.balance} >= 0`),
  ],
);
