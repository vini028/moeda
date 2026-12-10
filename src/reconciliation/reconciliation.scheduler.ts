import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  QUEUE_NAMES,
  RECONCILIATION_JOB,
  RECONCILIATION_SCHEDULER_PREFIX,
} from '../queues/queue.constants';
import { QueueProducerService } from '../queues/queue-producer.service';
import { resolveQueueDriver } from '../queues/queues.tokens';
import { SCHEDULE_RECONCILIATION_TRIGGER } from '../db/schema/reconciliation-runs.schema';
import { ReconciliationService } from './reconciliation.service';

export const RECONCILIATION_CRON = '0 4 * * *';

/**
 * Registers one BullMQ job scheduler per currency. Uses the queue's scheduler
 * instead of agendador em processo so the schedule survives restarts and is executed by a
 * worker, not by an in-process timer.
 */
@Injectable()
export class ReconciliationScheduler implements OnModuleInit {
  private readonly logger = new Logger(ReconciliationScheduler.name);

  constructor(
    private readonly service: ReconciliationService,
    private readonly producer: QueueProducerService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (resolveQueueDriver() !== 'bullmq') {
      return;
    }

    try {
      const currencies = await this.service.distinctCurrencies();
      for (const currency of currencies) {
        await this.producer.upsertScheduler(
          QUEUE_NAMES.RECONCILIATION,
          `${RECONCILIATION_SCHEDULER_PREFIX}-${currency}`,
          RECONCILIATION_CRON,
          {
            currency,
            trigger: SCHEDULE_RECONCILIATION_TRIGGER,
            job: RECONCILIATION_JOB,
          },
        );
      }
      this.logger.log(
        `${currencies.length} scheduler(s) de conciliação diária registrados.`,
      );
    } catch (error: unknown) {
      this.logger.error(
        `Falha ao registrar schedulers de conciliação: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
