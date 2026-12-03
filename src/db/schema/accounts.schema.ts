import {integer, numeric, pgTable, serial, timestamp, varchar} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

export const accounts = pgTable('accounts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  currency: varchar('currency', { length: 16 }).notNull().default('STBC'),
  // Ex.: até 36 dígitos no total e 8 casas decimais (ex.: 1000.12345678)
  balance: numeric('balance', { precision: 36, scale: 8 })
    .notNull()
    .default('0'),
  status: varchar('status', { length: 20 }).notNull().default('ACTIVE'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});