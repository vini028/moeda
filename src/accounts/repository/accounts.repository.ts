import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  accounts,
  AccountType,
} from '../../db/schema/accounts.schema';

export type DbExecutor =
  | NodePgDatabase
  | Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

export type Account = typeof accounts.$inferSelect;
export type InternalAccountType = Exclude<AccountType, 'USER'>;

export interface CreateAccountInput {
  userId: string;
  currency: string;
}

@Injectable()
export class AccountsRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  async create(data: CreateAccountInput, executor: DbExecutor = this.db) {
    const [created] = await executor
      .insert(accounts)
      .values({
        userId: data.userId,
        type: 'USER',
        currency: data.currency,
      })
      .returning();

    return created;
  }

  async findById(id: string, executor: DbExecutor = this.db) {
    const [account] = await executor
      .select()
      .from(accounts)
      .where(eq(accounts.id, id));

    return account ?? null;
  }

  async findByIdForUpdate(id: string, executor: DbExecutor = this.db) {
    const [account] = await executor
      .select()
      .from(accounts)
      .where(eq(accounts.id, id))
      .for('update');

    return account ?? null;
  }

  /**
   * Locks every requested account with a single
   * `SELECT ... WHERE id IN (...) ORDER BY id FOR UPDATE`, so locks are always
   * acquired in deterministic UUID order. This prevents deadlocks between
   * concurrent operations that touch the same accounts in different roles
   * (e.g. hold vs capture, A -> B vs B -> A transfers).
   */
  async lockAccounts(ids: string[], executor: DbExecutor = this.db) {
    const orderedIds = [...new Set(ids)];
    if (orderedIds.length === 0) {
      return [];
    }

    return executor
      .select()
      .from(accounts)
      .where(inArray(accounts.id, orderedIds))
      .orderBy(asc(accounts.id))
      .for('update');
  }

  /**
   * Returns the internal (SYSTEM or ESCROW) account for a currency, creating
   * it inside the caller's transaction when it does not exist yet.
   *
   * `ON CONFLICT DO NOTHING` + the partial unique index on (type, currency)
   * makes concurrent first-use safe: one transaction inserts, the others wait
   * and then read the committed row.
   */
  async ensureInternalAccount(
    type: InternalAccountType,
    currency: string,
    executor: DbExecutor = this.db,
  ) {
    await executor
      .insert(accounts)
      .values({
        userId: null,
        type,
        currency,
      })
      .onConflictDoNothing();

    const [account] = await executor
      .select()
      .from(accounts)
      .where(and(eq(accounts.type, type), eq(accounts.currency, currency)));

    return account ?? null;
  }

  findByUserId(userId: string, executor: DbExecutor = this.db) {
    return executor
      .select()
      .from(accounts)
      .where(eq(accounts.userId, userId));
  }

  async findInternalAccount(
    type: InternalAccountType,
    currency: string,
    executor: DbExecutor = this.db,
  ) {
    const [account] = await executor
      .select()
      .from(accounts)
      .where(and(eq(accounts.type, type), eq(accounts.currency, currency)));

    return account ?? null;
  }

  async updateBalances(
    id: string,
    nextValues: { balance: string; lockedBalance: string },
    executor: DbExecutor = this.db,
  ) {
    const [updated] = await executor
      .update(accounts)
      .set({
        balance: nextValues.balance,
        lockedBalance: nextValues.lockedBalance,
        updatedAt: sql`now()`,
      })
      .where(eq(accounts.id, id))
      .returning();

    return updated ?? null;
  }
}
