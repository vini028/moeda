import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import type { EnqueueOptions, QueueBackend, QueueStats } from './queue-backend';
import { QUEUE_BACKEND } from './queues.tokens';

/**
 * Producer API consumed by business code and by the outbox relay. It exists as
 * a class (not a bare BullMQ queue) so tests can replace it with an in-memory
 * double and assert the deterministic job id/options.
 */
@Injectable()
export class QueueProducerService implements OnApplicationShutdown {
  private readonly logger = new Logger(QueueProducerService.name);

  constructor(@Inject(QUEUE_BACKEND) private readonly backend: QueueBackend) {}

  enqueue(
    queue: string,
    name: string,
    data: Record<string, unknown>,
    options: EnqueueOptions = {},
  ): Promise<string | undefined> {
    return this.backend.enqueue(queue, name, data, options);
  }

  upsertScheduler(
    queue: string,
    schedulerId: string,
    cron: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    return this.backend.upsertScheduler(queue, schedulerId, cron, data);
  }

  getStats(): Promise<QueueStats[]> {
    return this.backend.getStats();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.backend.shutdown().catch((error: unknown) => {
      this.logger.warn(
        `Falha ao encerrar conexões de fila: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }
}
