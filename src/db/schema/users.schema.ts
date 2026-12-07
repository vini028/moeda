import { sql } from 'drizzle-orm';
import {
  check,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const USER_ROLES = ['admin', 'client'] as const;
export type UserRole = (typeof USER_ROLES)[number];
export const ADMIN_ROLE = 'admin' satisfies UserRole;
export const CLIENT_ROLE = 'client' satisfies UserRole;

export const USER_STATUSES = [
  'ACTIVE',
  'DISABLED',
  'PENDING_DELETION',
  'DELETED',
] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const ACTIVE_USER_STATUS = 'ACTIVE' satisfies UserStatus;
export const DISABLED_USER_STATUS = 'DISABLED' satisfies UserStatus;
export const PENDING_DELETION_USER_STATUS =
  'PENDING_DELETION' satisfies UserStatus;
export const DELETED_USER_STATUS = 'DELETED' satisfies UserStatus;

/**
 * Statuses an admin is allowed to assign through PATCH /users/:id. The
 * lifecycle-only statuses (pending deletion / deleted) are reached through
 * their own flows so the date columns always stay coherent.
 */
export const ADMIN_ASSIGNABLE_USER_STATUSES = [
  ACTIVE_USER_STATUS,
  DISABLED_USER_STATUS,
] as const;

/**
 * Builds an inline SQL list ("'a', 'b'") so CHECK constraints derive their
 * allowed values from the exported constants instead of repeating literals.
 */
const sqlStringList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

const sqlQuoted = (value: string) => sql.raw(`'${value}'`);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    passwordHash: varchar('password_hash', { length: 255 }).notNull(),
    // Any token issued before this instant is rejected, so a password change
    // revokes every previously issued access token.
    passwordChangedAt: timestamp('password_changed_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    role: varchar('role', { length: 16 })
      .$type<UserRole>()
      .notNull()
      .default(CLIENT_ROLE),
    status: varchar('status', { length: 20 })
      .$type<UserStatus>()
      .notNull()
      .default(ACTIVE_USER_STATUS),
    deletionScheduledAt: timestamp('deletion_scheduled_at', {
      withTimezone: true,
    }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'users_role_check',
      sql`${table.role} in (${sqlStringList(USER_ROLES)})`,
    ),
    check(
      'users_status_check',
      sql`${table.status} in (${sqlStringList(USER_STATUSES)})`,
    ),
    // status and lifecycle dates must agree: the date exists exactly when the
    // matching status is set.
    check(
      'users_deletion_schedule_check',
      sql`(${table.status} = ${sqlQuoted(PENDING_DELETION_USER_STATUS)} AND ${table.deletionScheduledAt} is not null) or (${table.status} <> ${sqlQuoted(PENDING_DELETION_USER_STATUS)} AND ${table.deletionScheduledAt} is null)`,
    ),
    check(
      'users_deleted_at_check',
      sql`(${table.status} = ${sqlQuoted(DELETED_USER_STATUS)} AND ${table.deletedAt} is not null) or (${table.status} <> ${sqlQuoted(DELETED_USER_STATUS)} AND ${table.deletedAt} is null)`,
    ),
  ],
);
