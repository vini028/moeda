import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, lte } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../db/db-executor';
import {
  FAILED_OUTBOX_STATUS,
  OutboxAggregateType,
  OutboxEvent,
  OutboxEventType,
  PENDING_OUTBOX_STATUS,
  PUBLISHED_OUTBOX_STATUS,
  outboxEvents,
} from '../db/schema/outbox-events.schema';

export interface InsertOutboxEventInput {
  eventType: OutboxEventType;
  aggregateType: OutboxAggregateType;
  aggregateId: string;
  payload: Record<string, unknown>;
  dedupeKey: string;
}

@Injectable()
export class OutboxRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  async insert(
    input: InsertOutboxEventInput,
    executor: DbExecutor = this.db,
  ): Promise<OutboxEvent | null> {
    const [row] = await executor
      .insert(outboxEvents)
      .values({
        eventType: input.eventType,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        payload: input.payload,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing({
        target: [outboxEvents.eventType, outboxEvents.dedupeKey],
      })
      .returning();

    return row ?? null;
  }

  /**
   * Locks a batch of due events with FOR UPDATE SKIP LOCKED so concurrent relays
   * never publish the same event twice.
   */
  claimPending(
    limit: number,
    now: Date,
    executor: DbExecutor = this.db,
  ): Promise<OutboxEvent[]> {
    return executor
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.status, PENDING_OUTBOX_STATUS),
          lte(outboxEvents.availableAt, now),
        ),
      )
      .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.createdAt))
      .limit(limit)
      .for('update', { skipLocked: true });
  }

  async markPublished(
    id: string,
    publishedAt: Date,
    executor: DbExecutor = this.db,
  ): Promise<void> {
    await executor
      .update(outboxEvents)
      .set({
        status: PUBLISHED_OUTBOX_STATUS,
        publishedAt,
        lastError: null,
      })
      .where(eq(outboxEvents.id, id));
  }

  async markFailed(
    id: string,
    input: {
      attempts: number;
      availableAt: Date;
      lastError: string;
      status: typeof PENDING_OUTBOX_STATUS | typeof FAILED_OUTBOX_STATUS;
    },
    executor: DbExecutor = this.db,
  ): Promise<void> {
    await executor
      .update(outboxEvents)
      .set({
        status: input.status,
        attempts: input.attempts,
        availableAt: input.availableAt,
        lastError: input.lastError.slice(0, 2048),
      })
      .where(eq(outboxEvents.id, id));
  }

  async findById(
    id: string,
    executor: DbExecutor = this.db,
  ): Promise<OutboxEvent | null> {
    const [row] = await executor
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.id, id));

    return row ?? null;
  }

  findAll(): Promise<OutboxEvent[]> {
    return this.db
      .select()
      .from(outboxEvents)
      .orderBy(asc(outboxEvents.createdAt));
  }
}
