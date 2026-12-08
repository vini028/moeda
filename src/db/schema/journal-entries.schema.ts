import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { holds } from './holds.schema';
import { users } from './users.schema';

export const JOURNAL_ENTRY_TYPES = [
  'mint',
  'burn',
  'transfer',
  'hold',
  'release',
  'capture',
] as const;

export type JournalEntryType = (typeof JOURNAL_ENTRY_TYPES)[number];

/** Entry types that must reference the hold they act on. */
export const HOLD_JOURNAL_ENTRY_TYPES = [
  'hold',
  'release',
  'capture',
] as const;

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
    // Actor that triggered the operation.
    createdBy: uuid('created_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    // Optional bank reference (e.g. a wire transfer id) and the request
    // idempotency key that produced this entry, kept for audit correlation.
    reference: varchar('reference', { length: 255 }),
    idempotencyKey: varchar('idempotency_key', { length: 255 }),
    holdId: uuid('hold_id').references(() => holds.id, {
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
    // hold/release/capture are meaningless without the hold they move, and
    // every other entry type must not point at one.
    check(
      'journal_entries_hold_consistency_check',
      sql`((${table.type} in (${sqlStringList(HOLD_JOURNAL_ENTRY_TYPES)}) and ${table.holdId} is not null) or (${table.type} not in (${sqlStringList(HOLD_JOURNAL_ENTRY_TYPES)}) and ${table.holdId} is null))`,
    ),
  ],
);
