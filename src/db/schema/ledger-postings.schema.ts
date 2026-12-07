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
import { journalEntries } from './journal-entries.schema';

export const LEDGER_POSTING_TYPES = ['debit', 'credit'] as const;
export type LedgerPostingType = (typeof LEDGER_POSTING_TYPES)[number];

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const ledgerPostings = pgTable(
  'ledger_postings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    journalEntryId: uuid('journal_entry_id')
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'restrict' }),
    amount: numeric('amount', { precision: 36, scale: 8 }).notNull(),
    type: varchar('type', { length: 10 })
      .$type<LedgerPostingType>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'ledger_postings_type_check',
      sql`${table.type} in (${sqlStringList(LEDGER_POSTING_TYPES)})`,
    ),
    check('ledger_postings_amount_positive_check', sql`${table.amount} > 0`),
  ],
);
