import { Injectable } from '@nestjs/common';
import { ALL_QUEUE_NAMES } from './queue.constants';
import type { EnqueueOptions, QueueBackend, QueueStats } from './queue-backend';

/**
 * No-Redis backend used when QUEUES_DRIVER=memory (deterministic unit/E2E).
 * Real processing is driven by the test InMemoryQueue + drain(); this keeps the
 * app booting without Redis while preserving the producer contract.
 */
@Injectable()
export class MemoryQueueBackend implements QueueBackend {
  readonly jobs: Array<{
    queue: string;
    name: string;
    data: Record<string, unknown>;
    options: EnqueueOptions;
  }> = [];
  readonly schedulers: Array<{
    queue: string;
    schedulerId: string;
    cron: string;
    data: Record<string, unknown>;
  }> = [];

  async enqueue(
    queue: string,
    name: string,
    data: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<string | undefined> {
    if (
      options.jobId &&
      this.jobs.some((j) => j.options.jobId === options.jobId)
    ) {
      return options.jobId;
    }
    this.jobs.push({ queue, name, data, options });
    return options.jobId;
  }

  async upsertScheduler(
    queue: string,
    schedulerId: string,
    cron: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    this.schedulers.push({ queue, schedulerId, cron, data });
  }

  async getStats(): Promise<QueueStats[]> {
    return ALL_QUEUE_NAMES.map((queue) => ({
      queue,
      counts: { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 },
    }));
  }

  async shutdown(): Promise<void> {}
}
