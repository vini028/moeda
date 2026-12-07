import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

export const JOURNAL_ENTRY_TYPES = [
  'credit',
  'debit',
  'transfer',
  'hold',
  'release',
  'capture',
] as const;
export type JournalEntryType = (typeof JOURNAL_ENTRY_TYPES)[number];

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    description: varchar('description', { length: 255 }).notNull(),
    type: varchar('type', { length: 20 })
      .$type<JournalEntryType>()
      .notNull(),
    // Actor that triggered the operation. Nullable for system-originated
    // entries (future mint/burn settlement jobs).
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'journal_entries_type_check',
      sql`${table.type} in (${sqlStringList(JOURNAL_ENTRY_TYPES)})`,
    ),
  ],
);
