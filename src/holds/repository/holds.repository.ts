import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import { HoldStatus, holds } from '../../db/schema/holds.schema';

export type Hold = typeof holds.$inferSelect;

export interface CreateHoldInput {
  accountId: string;
  amount: string;
  reference?: string | null;
  description: string;
  createdBy: string;
}

export interface UpdateHoldInput {
  releasedAmount: string;
  capturedAmount: string;
  status: HoldStatus;
}

@Injectable()
export class HoldsRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  async create(
    input: CreateHoldInput,
    executor: DbExecutor = this.db,
  ): Promise<Hold> {
    const [row] = await executor
      .insert(holds)
      .values({
        accountId: input.accountId,
        amount: input.amount,
        reference: input.reference ?? null,
        description: input.description,
        createdBy: input.createdBy,
      })
      .returning();

    return row;
  }

  async findById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<Hold | null> {
    const [row] = await executor
      .select()
      .from(holds)
      .where(eq(holds.id, id));

    return row ?? null;
  }

  async findByIdForUpdate(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<Hold | null> {
    const [row] = await executor
      .select()
      .from(holds)
      .where(eq(holds.id, id))
      .for('update');

    return row ?? null;
  }

  async update(
    id: string,
    input: UpdateHoldInput,
    executor: DbExecutor = this.db,
  ): Promise<Hold> {
    const [row] = await executor
      .update(holds)
      .set({
        releasedAmount: input.releasedAmount,
        capturedAmount: input.capturedAmount,
        status: input.status,
      })
      .where(eq(holds.id, id))
      .returning();

    return row;
  }

  findByAccountId(
    accountId: string,
    executor: DbExecutor = this.db,
  ): Promise<Hold[]> {
    return executor
      .select()
      .from(holds)
      .where(eq(holds.accountId, accountId))
      .orderBy(asc(holds.createdAt), asc(holds.id));
  }
}
