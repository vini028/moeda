import {
  pgTable,
  uuid,
  varchar,
  numeric,
  timestamp,
  check,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.schema';

export const ACCOUNT_TYPES = ['USER', 'SYSTEM', 'ESCROW'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // USER accounts always have an owner. SYSTEM/ESCROW accounts are internal
    // and intentionally unowned so they never appear in a user's account list.
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    type: varchar('type', { length: 16 }).notNull().default('USER'),
    currency: varchar('currency', { length: 16 }).notNull().default('STBC'),
    balance: numeric('balance', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    lockedBalance: numeric('locked_balance', { precision: 36, scale: 8 })
      .notNull()
      .default('0'),
    status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    check(
      'accounts_type_check',
      sql`${table.type} in ('USER', 'SYSTEM', 'ESCROW')`,
    ),
    check(
      'accounts_owner_check',
      sql`(${table.type} = 'USER' AND ${table.userId} is not null) or (${table.type} <> 'USER' AND ${table.userId} is null)`,
    ),
    uniqueIndex('accounts_user_currency_unique')
      .on(table.userId, table.currency)
      .where(sql`${table.type} = 'USER'`),
    uniqueIndex('accounts_internal_currency_unique')
      .on(table.type, table.currency)
      .where(sql`${table.type} <> 'USER'`),
  ],
);
