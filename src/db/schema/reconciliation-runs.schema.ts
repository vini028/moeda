import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

export const RECONCILIATION_TRIGGERS = ['SCHEDULE', 'MANUAL'] as const;
export type ReconciliationTrigger = (typeof RECONCILIATION_TRIGGERS)[number];
export const SCHEDULE_RECONCILIATION_TRIGGER =
  'SCHEDULE' satisfies ReconciliationTrigger;
export const MANUAL_RECONCILIATION_TRIGGER =
  'MANUAL' satisfies ReconciliationTrigger;

const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * One reconciliation execution per currency. `violations` keeps the full audit
 * result so an operator can inspect exactly what diverged.
 */
export const reconciliationRuns = pgTable(
  'reconciliation_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    currency: varchar('currency', { length: 16 }).notNull(),
    trigger: varchar('trigger', { length: 16 })
      .$type<ReconciliationTrigger>()
      .notNull(),
    ok: boolean('ok').notNull(),
    violations: jsonb('violations').$type<unknown[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    triggeredBy: uuid('triggered_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
  },
  (table) => [
    check(
      'reconciliation_runs_trigger_check',
      sql`${table.trigger} in (${sqlStringList(RECONCILIATION_TRIGGERS)})`,
    ),
    check(
      'reconciliation_runs_currency_check',
      sql`${table.currency} ~ '^[A-Z0-9]{2,16}$'`,
    ),
    check(
      'reconciliation_runs_triggered_by_check',
      sql`(${table.trigger} = 'MANUAL' and ${table.triggeredBy} is not null) or (${table.trigger} = 'SCHEDULE' and ${table.triggeredBy} is null)`,
    ),
    index('reconciliation_runs_currency_started_idx').on(
      table.currency,
      table.startedAt,
    ),
  ],
);

export type ReconciliationRun = typeof reconciliationRuns.$inferSelect;
