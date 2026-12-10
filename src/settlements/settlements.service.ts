import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IdempotencyService,
  IdempotentResult,
} from '../common/idempotency/idempotency.service';
import { mapPgError } from '../common/errors/pg-error.util';
import { DbExecutor } from '../db/db-executor';
import {
  BURN_PAYOUT_SETTLEMENT_KIND,
  FAILED_SETTLEMENT_STATUS,
  MINT_SETTLEMENT_KIND,
  PENDING_SETTLEMENT_STATUS,
  Settlement,
  SettlementKind,
} from '../db/schema/settlements.schema';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES } from '../queues/queue.constants';
import { QueueProducerService } from '../queues/queue-producer.service';
import {
  CreateSettlementInput,
  ListSettlementsInput,
  SettlementsRepository,
} from './repository/settlements.repository';

export interface RetrySettlementResult {
  settlement: Settlement;
  jobId: string;
}

@Injectable()
export class SettlementsService {
  constructor(
    private readonly repository: SettlementsRepository,
    private readonly idempotencyService: IdempotencyService,
    private readonly producer: QueueProducerService,
  ) {}

  /** Called inside the mint/burn transaction, next to the ledger write. */
  createForJournalEntry(
    input: CreateSettlementInput,
    tx: DbExecutor,
  ): Promise<Settlement> {
    return this.repository.insert(input, tx);
  }

  list(input: ListSettlementsInput): Promise<Settlement[]> {
    return this.repository.list(input);
  }

  async findOne(id: string): Promise<Settlement> {
    const settlement = await this.repository.findById(id);
    if (!settlement) {
      throw new NotFoundException(`Settlement ${id} não encontrado`);
    }
    return settlement;
  }

  /**
   * Requeues a FAILED settlement with a fresh deterministic job id derived from
   * the manual attempt number, guarded by the request Idempotency-Key.
   */
  retry(
    actorId: string,
    key: string,
    id: string,
  ): Promise<IdempotentResult<RetrySettlementResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'settlements:retry',
        key,
        payload: { id },
      },
      async (tx) => {
        const settlement = await this.repository.findByIdForUpdate(id, tx);
        if (!settlement) {
          throw new NotFoundException(`Settlement ${id} não encontrado`);
        }
        if (settlement.status !== FAILED_SETTLEMENT_STATUS) {
          throw new BadRequestException(
            'Apenas settlements com status FAILED podem ser reprocessados',
          );
        }

        const attempt = settlement.attempts + 1;
        const jobId = deterministicJobId(
          this.queueFor(settlement.kind),
          settlement.kind,
          settlement.id,
          `manual-${attempt}`,
        );
        await this.producer.enqueue(
          this.queueFor(settlement.kind),
          settlement.kind === MINT_SETTLEMENT_KIND
            ? 'settle-mint'
            : 'settle-burn',
          { settlementId: settlement.id },
          { jobId },
        );

        const updated = await this.repository.update(
          settlement.id,
          {
            status: PENDING_SETTLEMENT_STATUS,
            attempts: attempt,
            lastError: null,
            completedAt: null,
          },
          tx,
        );

        return {
          status: 200,
          body: { settlement: updated, jobId },
        };
      },
    );
  }

  private queueFor(kind: SettlementKind): string {
    return kind === BURN_PAYOUT_SETTLEMENT_KIND
      ? QUEUE_NAMES.BURN_PAYOUT
      : QUEUE_NAMES.MINT_SETTLEMENT;
  }

  private async runIdempotent<T>(
    input: Parameters<IdempotencyService['run']>[0],
    work: (tx: DbExecutor) => Promise<{ status: number; body: T }>,
  ): Promise<IdempotentResult<T>> {
    try {
      return await this.idempotencyService.run(input, work);
    } catch (error) {
      mapPgError(error);
    }
  }
}
