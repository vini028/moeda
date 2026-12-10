import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  numeric,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { accounts } from './accounts.schema';
import { journalEntries } from './journal-entries.schema';

export const SETTLEMENT_KINDS = ['MINT', 'BURN_PAYOUT'] as const;
export type SettlementKind = (typeof SETTLEMENT_KINDS)[number];
export const MINT_SETTLEMENT_KIND = 'MINT' satisfies SettlementKind;
export const BURN_PAYOUT_SETTLEMENT_KIND =
  'BURN_PAYOUT' satisfies SettlementKind;

export const SETTLEMENT_STATUSES = ['PENDING', 'COMPLETED', 'FAILED'] as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];
export const PENDING_SETTLEMENT_STATUS = 'PENDING' satisfies SettlementStatus;
export const COMPLETED_SETTLEMENT_STATUS =
  'COMPLETED' satisfies SettlementStatus;
export const FAILED_SETTLEMENT_STATUS = 'FAILED' satisfies SettlementStatus;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

const sqlQuoted = (value: string) => sql.raw(`'${value}'`);

/**
 * External leg of a mint/burn. One settlement per journal entry; the row is
 * created together with the ledger write and completed asynchronously by the
 * settlement/payout worker.
 */
export const settlements = pgTable(
  'settlements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: varchar('kind', { length: 16 }).$type<SettlementKind>().notNull(),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'restrict' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    currency: varchar('currency', { length: 16 }).notNull(),
    amount: numeric('amount', { precision: 36, scale: 8 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<SettlementStatus>()
      .notNull()
      .default(PENDING_SETTLEMENT_STATUS),
    attempts: integer('attempts').notNull().default(0),
    externalReference: varchar('external_reference', { length: 255 }),
    lastError: varchar('last_error', { length: 2048 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    unique('settlements_journal_entry_id_unique').on(table.journalEntryId),
    check(
      'settlements_kind_check',
      sql`${table.kind} in (${sqlStringList(SETTLEMENT_KINDS)})`,
    ),
    check(
      'settlements_status_check',
      sql`${table.status} in (${sqlStringList(SETTLEMENT_STATUSES)})`,
    ),
    check('settlements_amount_positive_check', sql`${table.amount} > 0`),
    check(
      'settlements_attempts_non_negative_check',
      sql`${table.attempts} >= 0`,
    ),
    check(
      'settlements_completed_at_check',
      sql`(${table.status} = ${sqlQuoted(COMPLETED_SETTLEMENT_STATUS)} and ${table.completedAt} is not null) or (${table.status} <> ${sqlQuoted(COMPLETED_SETTLEMENT_STATUS)} and ${table.completedAt} is null)`,
    ),
  ],
);

export type Settlement = typeof settlements.$inferSelect;
