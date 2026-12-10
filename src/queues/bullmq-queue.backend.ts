import { Injectable, Logger } from '@nestjs/common';
import { IORedis } from './redis.factory';
import { Queue } from 'bullmq';
import {
  ALL_QUEUE_NAMES,
  QUEUE_DEFINITIONS,
  QueueName,
} from './queue.constants';
import type { EnqueueOptions, QueueBackend, QueueStats } from './queue-backend';

/**
 * BullMQ-backed producer. A single Redis connection is shared by every Queue;
 * Workers use their own connections (see QueueWorkersService).
 */
@Injectable()
export class BullmqQueueBackend implements QueueBackend {
  private readonly logger = new Logger(BullmqQueueBackend.name);
  private connection: IORedis | null = null;
  private readonly queues = new Map<QueueName, Queue>();

  private ensureConnection(): IORedis {
    if (!this.connection) {
      this.connection = new IORedis({
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
        password: process.env.REDIS_PASSWORD,
        maxRetriesPerRequest: null,
      });
    }
    return this.connection;
  }

  private queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, { connection: this.ensureConnection() });
      this.queues.set(name, queue);
    }
    return queue;
  }

  async enqueue(
    queueName: string,
    name: string,
    data: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<string | undefined> {
    const definition = QUEUE_DEFINITIONS[queueName as QueueName];
    const queue = this.queue(queueName as QueueName);
    const job = await queue.add(name, data, {
      jobId: options.jobId,
      delay: options.delay,
      attempts: definition?.attempts,
      backoff: definition
        ? { type: 'exponential', delay: definition.backoffDelayMs }
        : undefined,
      removeOnComplete: definition?.removeOnComplete,
      removeOnFail: definition?.removeOnFail,
    });
    return job.id;
  }

  async upsertScheduler(
    queueName: string,
    schedulerId: string,
    cron: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    const definition = QUEUE_DEFINITIONS[queueName as QueueName];
    const queue = this.queue(queueName as QueueName);
    await queue.upsertJobScheduler(
      schedulerId,
      { pattern: cron },
      {
        name: 'scheduled',
        data,
        opts: {
          attempts: definition?.attempts,
          backoff: definition
            ? { type: 'exponential', delay: definition.backoffDelayMs }
            : undefined,
          removeOnComplete: definition?.removeOnComplete,
          removeOnFail: definition?.removeOnFail,
        },
      },
    );
    this.logger.log(
      `Scheduler ${schedulerId} registrado na fila ${queueName}.`,
    );
  }

  async getStats(): Promise<QueueStats[]> {
    return Promise.all(
      ALL_QUEUE_NAMES.map(async (name) => {
        const counts = await this.queue(name).getJobCounts(
          'waiting',
          'active',
          'delayed',
          'failed',
          'completed',
        );
        return {
          queue: name,
          counts: {
            waiting: counts.waiting ?? 0,
            active: counts.active ?? 0,
            delayed: counts.delayed ?? 0,
            failed: counts.failed ?? 0,
            completed: counts.completed ?? 0,
          },
        };
      }),
    );
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.queues.clear();
    if (this.connection) {
      await this.connection.quit();
      this.connection = null;
    }
  }
}
