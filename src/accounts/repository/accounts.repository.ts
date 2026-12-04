import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { accounts } from '../../db/schema/accounts.schema';

export type DbExecutor =
  | NodePgDatabase
  | Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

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

  findByUserId(userId: string, executor: DbExecutor = this.db) {
    return executor
      .select()
      .from(accounts)
      .where(eq(accounts.userId, userId));
  }

  async updateBalance(
    id: string,
    nextBalance: string,
    executor: DbExecutor = this.db,
  ) {
    const [updated] = await executor
      .update(accounts)
      .set({
        balance: nextBalance,
        updatedAt: sql`now()`,
      })
      .where(eq(accounts.id, id))
      .returning();

    return updated ?? null;
  }
}