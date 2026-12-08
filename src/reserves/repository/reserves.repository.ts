import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import {
  RESERVE_ENTRY_TYPES,
  ReserveEntryType,
  reserveEntries,
} from '../../db/schema/reserve-entries.schema';
import { reserves } from '../../db/schema/reserves.schema';

export type Reserve = typeof reserves.$inferSelect;
export type ReserveEntry = typeof reserveEntries.$inferSelect;

export interface InsertReserveEntryInput {
  currency: string;
  type: ReserveEntryType;
  amount: string;
  reference?: string | null;
  description: string;
  createdBy: string;
  idempotencyKey?: string | null;
}

@Injectable()
export class ReservesRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  /**
   * Creates the currency reserve row when missing and locks it FOR UPDATE.
   * This is the second lock in the global order (after idempotency), so every
   * mint/withdrawal of a currency serialises here.
   */
  async lockReserve(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<Reserve> {
    await executor
      .insert(reserves)
      .values({ currency })
      .onConflictDoNothing({ target: reserves.currency });

    const [row] = await executor
      .select()
      .from(reserves)
      .where(eq(reserves.currency, currency))
      .for('update');

    // The insert above guarantees the row exists inside this transaction.
    return row!;
  }

  async findReserve(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<Reserve | null> {
    const [row] = await executor
      .select()
      .from(reserves)
      .where(eq(reserves.currency, currency));

    return row ?? null;
  }

  async updateBalance(
    currency: string,
    balance: string,
    executor: DbExecutor = this.db,
  ): Promise<Reserve> {
    const [row] = await executor
      .update(reserves)
      .set({ balance, updatedAt: sql`now()` })
      .where(eq(reserves.currency, currency))
      .returning();

    return row;
  }

  async insertEntry(
    input: InsertReserveEntryInput,
    executor: DbExecutor = this.db,
  ): Promise<ReserveEntry> {
    const [row] = await executor
      .insert(reserveEntries)
      .values({
        currency: input.currency,
        type: input.type,
        amount: input.amount,
        reference: input.reference ?? null,
        description: input.description,
        createdBy: input.createdBy,
        idempotencyKey: input.idempotencyKey ?? null,
      })
      .returning();

    return row;
  }

  async findEntries(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<ReserveEntry[]> {
    return executor
      .select()
      .from(reserveEntries)
      .where(eq(reserveEntries.currency, currency));
  }

  isEntryType(value: string): value is ReserveEntryType {
    return (RESERVE_ENTRY_TYPES as readonly string[]).includes(value);
  }
}
