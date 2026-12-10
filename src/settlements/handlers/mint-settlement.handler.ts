import { Injectable, Logger } from '@nestjs/common';
import { DbExecutor } from '../../db/db-executor';
import {
  COMPLETED_SETTLEMENT_STATUS,
  FAILED_SETTLEMENT_STATUS,
  PENDING_SETTLEMENT_STATUS,
  Settlement,
} from '../../db/schema/settlements.schema';
import { OutboxService } from '../../outbox/outbox.service';
import { JobContext } from '../../queues/queue-handler.registry';
import { SettlementGateway } from '../gateways/gateway.interfaces';
import { SettlementsRepository } from '../repository/settlements.repository';

export interface SettlementJobData {
  settlementId: string;
}

/**
 * Confirms the external leg of a mint. The gateway call is idempotent by
 * settlementId, and the settlement row is locked FOR UPDATE before completing,
 * so a re-delivered job is a no-op.
 */
@Injectable()
export class MintSettlementHandler {
  private readonly logger = new Logger(MintSettlementHandler.name);

  constructor(
    private readonly repository: SettlementsRepository,
    private readonly gateway: SettlementGateway,
    private readonly outbox: OutboxService,
  ) {}

  async handle(
    data: Record<string, unknown>,
    context: JobContext,
  ): Promise<void> {
    const { settlementId } = data as unknown as SettlementJobData;
    const settlement = await this.repository.findById(settlementId);
    if (!settlement) {
      throw new Error(`Settlement ${settlementId} não encontrado`);
    }
    if (settlement.status === COMPLETED_SETTLEMENT_STATUS) {
      return;
    }
    if (settlement.status === FAILED_SETTLEMENT_STATUS) {
      return;
    }

    try {
      const result = await this.gateway.confirmMint({
        settlementId: settlement.id,
        accountId: settlement.accountId,
        currency: settlement.currency,
        amount: settlement.amount,
      });

      await this.repository.transaction(async (tx) => {
        const locked = await this.repository.findByIdForUpdate(
          settlement.id,
          tx,
        );
        if (!locked || locked.status === COMPLETED_SETTLEMENT_STATUS) {
          return;
        }
        await this.repository.update(
          settlement.id,
          {
            status: COMPLETED_SETTLEMENT_STATUS,
            attempts: context.attemptsMade + 1,
            externalReference: result.externalReference,
            lastError: null,
            completedAt: new Date(),
          },
          tx,
        );
      });
    } catch (error: unknown) {
      await this.failOrRetry(settlement, context, error);
      throw error;
    }
  }

  private async failOrRetry(
    settlement: Settlement,
    context: JobContext,
    error: unknown,
  ): Promise<void> {
    const message = this.errorMessage(error);
    const exhausted = context.attemptsMade + 1 >= context.attempts;

    await this.repository.transaction(async (tx) => {
      const locked = await this.repository.findByIdForUpdate(settlement.id, tx);
      if (!locked || locked.status === COMPLETED_SETTLEMENT_STATUS) {
        return;
      }

      if (!exhausted) {
        await this.repository.update(
          settlement.id,
          {
            status: PENDING_SETTLEMENT_STATUS,
            attempts: context.attemptsMade + 1,
            lastError: message,
          },
          tx,
        );
        return;
      }

      await this.repository.update(
        settlement.id,
        {
          status: FAILED_SETTLEMENT_STATUS,
          attempts: context.attemptsMade + 1,
          lastError: message,
        },
        tx,
      );
      await this.recordFailure(settlement, message, tx);
      this.logger.error(
        `Settlement ${settlement.id} falhou definitivamente: ${message}`,
      );
    });
  }

  private recordFailure(
    settlement: Settlement,
    message: string,
    tx: DbExecutor,
  ): Promise<unknown> {
    return this.outbox.record(
      {
        eventType: 'settlement.failed',
        aggregateType: 'settlement',
        aggregateId: settlement.id,
        dedupeKey: settlement.id,
        payload: {
          settlementId: settlement.id,
          kind: settlement.kind,
          accountId: settlement.accountId,
          currency: settlement.currency,
          amount: settlement.amount,
          error: message,
        },
      },
      tx,
    );
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error
      ? error.message
      : 'Falha na liquidação do mint';
  }
}
