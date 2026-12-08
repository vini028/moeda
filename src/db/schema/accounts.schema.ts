import { sql } from 'drizzle-orm';
import {
  check,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

export const ACCOUNT_TYPES = ['USER', 'SYSTEM', 'ESCROW'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];
export const USER_ACCOUNT_TYPE = 'USER' satisfies AccountType;
export const SYSTEM_ACCOUNT_TYPE = 'SYSTEM' satisfies AccountType;
export const ESCROW_ACCOUNT_TYPE = 'ESCROW' satisfies AccountType;

export const ACCOUNT_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const ACTIVE_ACCOUNT_STATUS = 'ACTIVE' satisfies AccountStatus;
export const INACTIVE_ACCOUNT_STATUS = 'INACTIVE' satisfies AccountStatus;

export const CURRENCY_REGEX = /^[A-Z0-9]{2,16}$/;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

const sqlQuoted = (value: string) => sql.raw(`'${value}'`);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // USER accounts always have an owner. SYSTEM/ESCROW accounts are internal
    // and intentionally unowned so they never appear in a user's account list.
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    type: varchar('type', { length: 16 })
      .$type<AccountType>()
      .notNull()
      .default('USER'),
    currency: varchar('currency', { length: 16 }).notNull().default('STBC'),
    balance: numeric('balance', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    lockedBalance: numeric('locked_balance', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    status: varchar('status', { length: 20 })
      .$type<AccountStatus>()
      .notNull()
      .default('ACTIVE'),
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
      'accounts_type_check',
      sql`${table.type} in (${sqlStringList(ACCOUNT_TYPES)})`,
    ),
    check(
      'accounts_status_check',
      sql`${table.status} in (${sqlStringList(ACCOUNT_STATUSES)})`,
    ),
    check(
      'accounts_currency_check',
      sql`${table.currency} ~ '^[A-Z0-9]{2,16}$'`,
    ),
    check(
      'accounts_owner_check',
      sql`(${table.type} = ${sqlQuoted(USER_ACCOUNT_TYPE)} AND ${table.userId} is not null) or (${table.type} <> ${sqlQuoted(USER_ACCOUNT_TYPE)} AND ${table.userId} is null)`,
    ),
    // Balance invariants enforced by the database itself, independent of the
    // service layer. SYSTEM is the net-issuance account and may be <= 0;
    // ESCROW must never be negative; internal accounts never lock funds.
    check(
      'accounts_locked_balance_non_negative_check',
      sql`${table.lockedBalance} >= 0`,
    ),
    check(
      'accounts_user_balance_non_negative_check',
      sql`${table.type} <> ${sqlQuoted(USER_ACCOUNT_TYPE)} OR ${table.balance} >= 0`,
    ),
    check(
      'accounts_user_locked_within_balance_check',
      sql`${table.type} <> ${sqlQuoted(USER_ACCOUNT_TYPE)} OR ${table.lockedBalance} <= ${table.balance}`,
    ),
    check(
      'accounts_escrow_balance_non_negative_check',
      sql`${table.type} <> ${sqlQuoted(ESCROW_ACCOUNT_TYPE)} OR ${table.balance} >= 0`,
    ),
    check(
      'accounts_internal_no_locked_balance_check',
      sql`${table.type} = ${sqlQuoted(USER_ACCOUNT_TYPE)} OR ${table.lockedBalance} = 0`,
    ),
    // SYSTEM represents net issuance and can never hold a positive balance:
    // every mint leaves it negative and every burn moves it towards zero.
    check(
      'accounts_system_balance_non_positive_check',
      sql`${table.type} <> ${sqlQuoted(SYSTEM_ACCOUNT_TYPE)} OR ${table.balance} <= 0`,
    ),
    uniqueIndex('accounts_user_currency_unique')
      .on(table.userId, table.currency)
      .where(sql`${table.type} = ${sqlQuoted(USER_ACCOUNT_TYPE)}`),
    uniqueIndex('accounts_internal_currency_unique')
      .on(table.type, table.currency)
      .where(sql`${table.type} <> ${sqlQuoted(USER_ACCOUNT_TYPE)}`),
  ],
);
