import { sql } from 'drizzle-orm';
import {
  index,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { users } from './users.schema';

/**
 * In-app notification for the user that owns the account involved in an event.
 * The expression unique index deduplicates an event delivered more than once:
 * one notification per (user, type, eventId).
 */
export const userNotifications = pgTable(
  'user_notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    type: varchar('type', { length: 64 }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('user_notifications_event_unique').on(
      table.userId,
      table.type,
      sql`(${table.payload} ->> 'eventId')`,
    ),
    index('user_notifications_user_created_idx').on(
      table.userId,
      table.createdAt,
    ),
  ],
);

export type UserNotification = typeof userNotifications.$inferSelect;
