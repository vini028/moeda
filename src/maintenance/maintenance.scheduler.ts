import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  IDEMPOTENCY_CLEANUP_SCHEDULER_ID,
  MAINTENANCE_JOBS,
  QUEUE_NAMES,
  USER_DELETION_SCHEDULER_ID,
} from '../queues/queue.constants';
import { QueueProducerService } from '../queues/queue-producer.service';
import { resolveQueueDriver } from '../queues/queues.tokens';

export const USER_DELETION_CRON = '0 3 * * *';
export const IDEMPOTENCY_CLEANUP_CRON = '30 3 * * *';

/**
 * Registers the maintenance jobs on the queue scheduler instead of an
 * in-process agendador em processo timer, so the schedule survives restarts and is executed by
 * a worker. Only meaningful with the BullMQ driver.
 */
@Injectable()
export class MaintenanceScheduler implements OnModuleInit {
  private readonly logger = new Logger(MaintenanceScheduler.name);

  constructor(private readonly producer: QueueProducerService) {}

  async onModuleInit(): Promise<void> {
    if (resolveQueueDriver() !== 'bullmq') {
      return;
    }

    try {
      await this.producer.upsertScheduler(
        QUEUE_NAMES.MAINTENANCE,
        USER_DELETION_SCHEDULER_ID,
        USER_DELETION_CRON,
        { job: MAINTENANCE_JOBS.PURGE_USER_DELETIONS },
      );
      await this.producer.upsertScheduler(
        QUEUE_NAMES.MAINTENANCE,
        IDEMPOTENCY_CLEANUP_SCHEDULER_ID,
        IDEMPOTENCY_CLEANUP_CRON,
        { job: MAINTENANCE_JOBS.PURGE_IDEMPOTENCY_KEYS },
      );
      this.logger.log('Schedulers de manutenção registrados.');
    } catch (error: unknown) {
      this.logger.error(
        `Falha ao registrar schedulers de manutenção: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
