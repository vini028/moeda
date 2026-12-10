import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import {
  Settlement,
  SettlementKind,
  SettlementStatus,
  settlements,
} from '../../db/schema/settlements.schema';

export interface CreateSettlementInput {
  kind: SettlementKind;
  journalEntryId: string;
  accountId: string;
  currency: string;
  amount: string;
}

export interface ListSettlementsInput {
  status?: SettlementStatus;
  kind?: SettlementKind;
  limit: number;
  offset: number;
}

export interface UpdateSettlementInput {
  status: SettlementStatus;
  attempts?: number;
  externalReference?: string | null;
  lastError?: string | null;
  completedAt?: Date | null;
}

@Injectable()
export class SettlementsRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  async insert(
    input: CreateSettlementInput,
    executor: DbExecutor = this.db,
  ): Promise<Settlement> {
    const [row] = await executor
      .insert(settlements)
      .values({
        kind: input.kind,
        journalEntryId: input.journalEntryId,
        accountId: input.accountId,
        currency: input.currency,
        amount: input.amount,
      })
      .returning();

    return row;
  }

  async findById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<Settlement | null> {
    const [row] = await executor
      .select()
      .from(settlements)
      .where(eq(settlements.id, id));

    return row ?? null;
  }

  async findByIdForUpdate(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<Settlement | null> {
    const [row] = await executor
      .select()
      .from(settlements)
      .where(eq(settlements.id, id))
      .for('update');

    return row ?? null;
  }

  async update(
    id: string,
    input: UpdateSettlementInput,
    executor: DbExecutor = this.db,
  ): Promise<Settlement> {
    const [row] = await executor
      .update(settlements)
      .set({
        status: input.status,
        attempts: input.attempts,
        externalReference:
          input.externalReference === undefined
            ? undefined
            : input.externalReference,
        lastError: input.lastError === undefined ? undefined : input.lastError,
        completedAt:
          input.completedAt === undefined ? undefined : input.completedAt,
        updatedAt: sql`now()`,
      })
      .where(eq(settlements.id, id))
      .returning();

    return row;
  }

  list(
    input: ListSettlementsInput,
    executor: DbExecutor = this.db,
  ): Promise<Settlement[]> {
    const conditions = [
      input.status ? eq(settlements.status, input.status) : undefined,
      input.kind ? eq(settlements.kind, input.kind) : undefined,
    ].filter((condition): condition is NonNullable<typeof condition> =>
      Boolean(condition),
    );

    const query = executor.select().from(settlements);
    const filtered =
      conditions.length > 0 ? query.where(and(...conditions)) : query;

    return filtered
      .orderBy(desc(settlements.createdAt), desc(settlements.id))
      .limit(input.limit)
      .offset(input.offset);
  }
}
