import { pgTable, uuid, varchar, timestamp, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const JOURNAL_ENTRY_TYPES = [
  'credit',
  'debit',
  'transfer',
  'hold',
  'release',
  'capture',
] as const;
export type JournalEntryType = (typeof JOURNAL_ENTRY_TYPES)[number];

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    description: varchar('description', { length: 255 }).notNull(),
    type: varchar('type', { length: 20 }).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    check(
      'journal_entries_type_check',
      sql`${table.type} in ('credit', 'debit', 'transfer', 'hold', 'release', 'capture')`,
    ),
  ],
);
