import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { Worker, Job } from 'bullmq';
import {
  ALL_QUEUE_NAMES,
  QUEUE_DEFINITIONS,
  QueueName,
} from './queue.constants';
import { createRedisConnection, IORedis } from './redis.factory';
import { QueueHandlerRegistry } from './queue-handler.registry';
import { resolveQueueDriver } from './queues.tokens';

/**
 * Owns one BullMQ Worker per queue. Workers are only created with the real
 * Redis driver; in deterministic tests QUEUES_DRIVER=memory and jobs are driven
 * synchronously by the in-memory queue instead.
 */
@Injectable()
export class QueueWorkersService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(QueueWorkersService.name);
  private readonly workers: Worker[] = [];
  private readonly connections: IORedis[] = [];

  constructor(private readonly registry: QueueHandlerRegistry) {}

  async onModuleInit(): Promise<void> {
    if (resolveQueueDriver() !== 'bullmq') {
      return;
    }

    for (const name of ALL_QUEUE_NAMES) {
      const definition = QUEUE_DEFINITIONS[name as QueueName];
      const connection = createRedisConnection();
      this.connections.push(connection);

      const worker = new Worker(name, (job: Job) => this.process(name, job), {
        connection,
        concurrency: definition.concurrency,
      });
      worker.on('failed', (job, error) => {
        this.logger.warn(
          `Job ${job?.id ?? '?'} da fila ${name} falhou (tentativa ${job?.attemptsMade ?? 0}): ${error.message}`,
        );
      });
      worker.on('error', (error) => {
        this.logger.error(`Erro no worker da fila ${name}: ${error.message}`);
      });
      this.workers.push(worker);
    }

    this.logger.log(`${this.workers.length} workers BullMQ iniciados.`);
  }

  private async process(queue: string, job: Job): Promise<void> {
    await this.registry.dispatch(queue, job.name, job.data, {
      attemptsMade: job.attemptsMade,
      attempts:
        job.opts.attempts ?? QUEUE_DEFINITIONS[queue as QueueName].attempts,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.workers.map((worker) => worker.close()));
    this.workers.length = 0;
    await Promise.all(
      this.connections.map((connection) => connection.quit().catch(() => {})),
    );
    this.connections.length = 0;
  }
}
