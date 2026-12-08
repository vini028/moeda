import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lte } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import { idempotencyKeys } from '../../db/schema/idempotency-keys.schema';

export interface IdempotencyKeyRow {
  id: string;
  scope: string;
  key: string;
  requestHash: string;
  responseStatus: number | null;
  responseBody: unknown;
  createdAt: Date;
  expiresAt: Date;
}

export interface InsertIdempotencyKeyInput {
  scope: string;
  key: string;
  requestHash: string;
  expiresAt: Date;
}

@Injectable()
export class IdempotencyRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  /** Drops an expired row so the same key can be reused after its TTL. */
  async deleteExpired(
    scope: string,
    key: string,
    now: Date,
    executor: DbExecutor = this.db,
  ): Promise<void> {
    await executor
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.scope, scope),
          eq(idempotencyKeys.key, key),
          lte(idempotencyKeys.expiresAt, now),
        ),
      );
  }

  /**
   * Reserves the (scope, key) pair. `ON CONFLICT DO NOTHING` makes concurrent
   * callers block on the unique index until the first transaction finishes and
   * then return no row.
   */
  async insertIfAbsent(
    input: InsertIdempotencyKeyInput,
    executor: DbExecutor = this.db,
  ): Promise<IdempotencyKeyRow | null> {
    const [row] = await executor
      .insert(idempotencyKeys)
      .values({
        scope: input.scope,
        key: input.key,
        requestHash: input.requestHash,
        expiresAt: input.expiresAt,
      })
      .onConflictDoNothing({
        target: [idempotencyKeys.scope, idempotencyKeys.key],
      })
      .returning();

    return row ?? null;
  }

  async findForUpdate(
    scope: string,
    key: string,
    executor: DbExecutor = this.db,
  ): Promise<IdempotencyKeyRow | null> {
    const [row] = await executor
      .select()
      .from(idempotencyKeys)
      .where(
        and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)),
      )
      .for('update');

    return row ?? null;
  }

  async complete(
    id: string,
    status: number,
    body: unknown,
    executor: DbExecutor = this.db,
  ): Promise<void> {
    await executor
      .update(idempotencyKeys)
      .set({ responseStatus: status, responseBody: body })
      .where(eq(idempotencyKeys.id, id));
  }

  async purgeExpired(
    now: Date,
    executor: DbExecutor = this.db,
  ): Promise<number> {
    const removed = await executor
      .delete(idempotencyKeys)
      .where(lte(idempotencyKeys.expiresAt, now))
      .returning({ id: idempotencyKeys.id });

    return removed.length;
  }
}
