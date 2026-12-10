import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DbExecutor } from '../../db/db-executor';
import { canonicalJson } from './canonical-json.util';
import { IdempotencyRepository } from './idempotency.repository';

export interface RunIdempotentInput {
  actorId: string;
  operation: string;
  key: string;
  payload: unknown;
  ttlHours?: number;
}

export interface IdempotentResult<T> {
  replayed: boolean;
  status: number;
  body: T;
}

const DEFAULT_TTL_HOURS = 24;
const HOUR_IN_MS = 60 * 60 * 1000;

/**
 * Runs a business operation at most once per (actor, operation, key).
 *
 * The key row and the business writes share one transaction:
 *   - the first request inserts the key, runs `work`, stores the response and
 *     commits everything together;
 *   - a concurrent request blocks on the unique index and, after the first
 *     commits, reads the stored response without running `work`;
 *   - a failed `work` rolls the whole transaction back, key row included, so a
 *     retry is allowed to execute again.
 *
 * Because the key is only meaningful while the transaction is open, there is no
 * "in progress" state and no failure cache.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly repository: IdempotencyRepository) {}

  run<T>(
    input: RunIdempotentInput,
    work: (tx: DbExecutor) => Promise<{ status: number; body: T }>,
  ): Promise<IdempotentResult<T>> {
    return this.repository.transaction((tx) =>
      this.runInTransaction(tx, input, work),
    );
  }

  /**
   * Same semantics as `run`, but reuses an already open transaction. Required
   * by queue handlers that must mark a settlement and move reserves atomically
   * with the idempotency row.
   */
  async runInTransaction<T>(
    tx: DbExecutor,
    input: RunIdempotentInput,
    work: (tx: DbExecutor) => Promise<{ status: number; body: T }>,
  ): Promise<IdempotentResult<T>> {
    const scope = `${input.actorId}:${input.operation}`;
    const requestHash = createHash('sha256')
      .update(canonicalJson(input.payload))
      .digest('hex');
    const ttlHours = input.ttlHours ?? DEFAULT_TTL_HOURS;

    const now = new Date();
    await this.repository.deleteExpired(scope, input.key, now, tx);

    const inserted = await this.repository.insertIfAbsent(
      {
        scope,
        key: input.key,
        requestHash,
        expiresAt: new Date(now.getTime() + ttlHours * HOUR_IN_MS),
      },
      tx,
    );

    if (inserted) {
      const result = await work(tx);
      const body = JSON.parse(JSON.stringify(result.body)) as T;
      await this.repository.complete(inserted.id, result.status, body, tx);
      return { replayed: false, status: result.status, body };
    }

    const existing = await this.repository.findForUpdate(scope, input.key, tx);
    if (!existing) {
      throw new UnprocessableEntityException(
        'Requisição idempotente em estado inconsistente; tente novamente',
      );
    }

    if (existing.requestHash.trim() !== requestHash) {
      throw new UnprocessableEntityException(
        'Idempotency-Key reutilizada com um payload diferente',
      );
    }

    return {
      replayed: true,
      status: existing.responseStatus ?? 200,
      body: existing.responseBody as T,
    };
  }
}
