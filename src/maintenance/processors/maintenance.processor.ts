import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import { MAINTENANCE_JOBS, QUEUE_NAMES } from '../../queues/queue.constants';
import { PurgeIdempotencyKeysHandler } from '../handlers/purge-idempotency-keys.handler';
import { PurgeUserDeletionsHandler } from '../handlers/purge-user-deletions.handler';

/** Thin adapter between the maintenance queue and its handlers. */
@Injectable()
export class MaintenanceProcessor implements OnModuleInit {
  constructor(
    private readonly purgeUserDeletions: PurgeUserDeletionsHandler,
    private readonly purgeIdempotencyKeys: PurgeIdempotencyKeysHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      QUEUE_NAMES.MAINTENANCE,
      MAINTENANCE_JOBS.PURGE_USER_DELETIONS,
      (data, context) => this.purgeUserDeletions.handle(data, context),
    );
    this.registry.register(
      QUEUE_NAMES.MAINTENANCE,
      MAINTENANCE_JOBS.PURGE_IDEMPOTENCY_KEYS,
      (data, context) => this.purgeIdempotencyKeys.handle(data, context),
    );
    // BullMQ job schedulers dispatch with the fixed job name 'scheduled'; the
    // actual maintenance job is selected by the `job` field in the payload.
    this.registry.register(
      QUEUE_NAMES.MAINTENANCE,
      'scheduled',
      (data, context) => this.dispatchScheduled(data, context),
    );
  }

  private async dispatchScheduled(
    data: Record<string, unknown>,
    context: JobContext,
  ): Promise<void> {
    const job = data.job;
    if (job === MAINTENANCE_JOBS.PURGE_USER_DELETIONS) {
      await this.purgeUserDeletions.handle(data, context);
      return;
    }
    if (job === MAINTENANCE_JOBS.PURGE_IDEMPOTENCY_KEYS) {
      await this.purgeIdempotencyKeys.handle(data, context);
      return;
    }
    throw new Error(`Job de manutenção desconhecido: ${String(job)}`);
  }
}
