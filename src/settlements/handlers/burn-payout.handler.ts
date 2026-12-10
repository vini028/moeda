import { Injectable, Logger } from '@nestjs/common';
import { DbExecutor } from '../../db/db-executor';
import {
  BURN_PAYOUT_SETTLEMENT_KIND,
  COMPLETED_SETTLEMENT_STATUS,
  FAILED_SETTLEMENT_STATUS,
  PENDING_SETTLEMENT_STATUS,
  Settlement,
} from '../../db/schema/settlements.schema';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { OutboxService } from '../../outbox/outbox.service';
import { JobContext } from '../../queues/queue-handler.registry';
import { ReservesService } from '../../reserves/reserves.service';
import { UsersRepository } from '../../users/repository/users.repository';
import { PayoutGateway } from '../gateways/gateway.interfaces';
import { SettlementsRepository } from '../repository/settlements.repository';
import type { SettlementJobData } from './mint-settlement.handler';

/**
 * Pays a burn externally and only then withdraws backing, atomically with the
 * settlement completion and an idempotency row keyed by `payout-<settlementId>`.
 * Retries re-call the gateway with the same key (it must not pay twice) and the
 * reserve withdrawal replays through the stored idempotent response.
 */
@Injectable()
export class BurnPayoutHandler {
  private readonly logger = new Logger(BurnPayoutHandler.name);

  constructor(
    private readonly repository: SettlementsRepository,
    private readonly gateway: PayoutGateway,
    private readonly reservesService: ReservesService,
    private readonly usersRepository: UsersRepository,
    private readonly idempotencyService: IdempotencyService,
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
    if (settlement.kind !== BURN_PAYOUT_SETTLEMENT_KIND) {
      throw new Error(`Settlement ${settlement.id} não é um payout de burn`);
    }
    if (
      settlement.status === COMPLETED_SETTLEMENT_STATUS ||
      settlement.status === FAILED_SETTLEMENT_STATUS
    ) {
      return;
    }

    try {
      const payout = await this.gateway.payout({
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

        const systemActorId =
          await this.usersRepository.findFirstActiveAdminId(tx);
        if (!systemActorId) {
          throw new Error(
            'Nenhum administrador ativo configurado para atuar como ator do sistema',
          );
        }

        await this.idempotencyService.runInTransaction(
          tx,
          {
            actorId: systemActorId,
            operation: `reserves:withdrawal:${settlement.currency}`,
            key: `payout-${settlement.id}`,
            payload: {
              settlementId: settlement.id,
              currency: settlement.currency,
              amount: settlement.amount,
            },
          },
          async (idempotentTx) => {
            const body = await this.reservesService.withdrawInTransaction(
              settlement.currency,
              systemActorId,
              `payout-${settlement.id}`,
              {
                amount: settlement.amount,
                description: `Retirada de lastro do burn ${settlement.id}`,
                reference: payout.externalReference,
              },
              idempotentTx,
            );
            return { status: 200, body };
          },
        );

        await this.repository.update(
          settlement.id,
          {
            status: COMPLETED_SETTLEMENT_STATUS,
            attempts: context.attemptsMade + 1,
            externalReference: payout.externalReference,
            lastError: null,
            completedAt: new Date(),
          },
          tx,
        );

        await this.outbox.record(
          {
            eventType: 'payout.completed',
            aggregateType: 'settlement',
            aggregateId: settlement.id,
            dedupeKey: `payout-${settlement.id}`,
            payload: {
              settlementId: settlement.id,
              accountId: settlement.accountId,
              currency: settlement.currency,
              amount: settlement.amount,
              externalReference: payout.externalReference,
            },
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
    const message =
      error instanceof Error ? error.message : 'Falha no payout do burn';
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
        `Payout ${settlement.id} falhou definitivamente: ${message}`,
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
}
