import { sql } from 'drizzle-orm';
import {
  check,
  numeric,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.schema';
import { users } from './users.schema';

export const HOLD_STATUSES = ['ACTIVE', 'CLOSED'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];
export const ACTIVE_HOLD_STATUS = 'ACTIVE' satisfies HoldStatus;
export const CLOSED_HOLD_STATUS = 'CLOSED' satisfies HoldStatus;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const sqlQuoted = (value: string) => sql.raw(`'${value}'`);

/**
 * A hold reserves funds of a USER account in ESCROW without moving ownership.
 * `released_amount` and `captured_amount` are cumulative; a hold is CLOSED
 * exactly when both cumulatives exhaust `amount`.
 *
 * Invariant enforced by the account service and audited in Fase 6:
 *   accounts.locked_balance = Σ(amount − released_amount − captured_amount)
 *   over every ACTIVE hold of the account.
 */
export const holds = pgTable(  'holds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 36, scale: 8 }).notNull(),
    releasedAmount: numeric('released_amount', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    capturedAmount: numeric('captured_amount', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    status: varchar('status', { length: 16 })
      .$type<HoldStatus>()
      .notNull()
      .default(ACTIVE_HOLD_STATUS),
    reference: varchar('reference', { length: 255 }),
    description: varchar('description', { length: 255 }).notNull(),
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
      'holds_status_check',
      sql`${table.status} in (${sqlStringList(HOLD_STATUSES)})`,
    ),
    check('holds_amount_positive_check', sql`${table.amount} > 0`),
    check(
      'holds_released_amount_non_negative_check',
      sql`${table.releasedAmount} >= 0`,
    ),
    check(
      'holds_captured_amount_non_negative_check',
      sql`${table.capturedAmount} >= 0`,
    ),
    check(
      'holds_total_within_amount_check',
      sql`${table.releasedAmount} + ${table.capturedAmount} <= ${table.amount}`,
    ),
    // A hold is CLOSED exactly when its remaining amount reaches zero.
    check(
      'holds_closed_consistency_check',
      sql`(${table.status} = ${sqlQuoted(CLOSED_HOLD_STATUS)}) = (${table.releasedAmount} + ${table.capturedAmount} = ${table.amount})`,
    ),
  ],
);

export type Hold = typeof holds.$inferSelect;
