import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, lt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { accounts } from '../../db/schema/accounts.schema';
import {
  ReconciliationRun,
  ReconciliationTrigger,
  reconciliationRuns,
} from '../../db/schema/reconciliation-runs.schema';
import { DbExecutor } from '../../db/db-executor';

export interface CreateReconciliationRunInput {
  currency: string;
  trigger: ReconciliationTrigger;
  triggeredBy: string | null;
}

export interface FinishReconciliationRunInput {
  ok: boolean;
  violations: unknown[];
}

@Injectable()
export class ReconciliationRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  /** Every currency that currently has at least one account. */
  distinctCurrencies(executor: DbExecutor = this.db): Promise<string[]> {
    return executor
      .selectDistinct({ currency: accounts.currency })
      .from(accounts)
      .orderBy(asc(accounts.currency))
      .then((rows) => rows.map((row) => row.currency));
  }

  async hasRunForDay(
    currency: string,
    dayStart: Date,
    dayEnd: Date,
    executor: DbExecutor = this.db,
  ): Promise<boolean> {
    const [row] = await executor
      .select({ id: reconciliationRuns.id })
      .from(reconciliationRuns)
      .where(
        and(
          eq(reconciliationRuns.currency, currency),
          gte(reconciliationRuns.startedAt, dayStart),
          lt(reconciliationRuns.startedAt, dayEnd),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  async insert(
    input: CreateReconciliationRunInput,
    executor: DbExecutor = this.db,
  ): Promise<ReconciliationRun> {
    const [row] = await executor
      .insert(reconciliationRuns)
      .values({
        currency: input.currency,
        trigger: input.trigger,
        triggeredBy: input.triggeredBy,
        ok: false,
        violations: [],
      })
      .returning();

    return row;
  }

  async finish(
    id: string,
    input: FinishReconciliationRunInput,
    executor: DbExecutor = this.db,
  ): Promise<ReconciliationRun> {
    const [row] = await executor
      .update(reconciliationRuns)
      .set({
        ok: input.ok,
        violations: input.violations,
        finishedAt: new Date(),
      })
      .where(eq(reconciliationRuns.id, id))
      .returning();

    return row;
  }

  async findById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<ReconciliationRun | null> {
    const [row] = await executor
      .select()
      .from(reconciliationRuns)
      .where(eq(reconciliationRuns.id, id));

    return row ?? null;
  }

  list(limit: number, offset: number): Promise<ReconciliationRun[]> {
    return this.db
      .select()
      .from(reconciliationRuns)
      .orderBy(desc(reconciliationRuns.startedAt), desc(reconciliationRuns.id))
      .limit(limit)
      .offset(offset);
  }
}
