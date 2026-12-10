import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { DbExecutor } from '../db/db-executor';
import {
  FAILED_OUTBOX_STATUS,
  PENDING_OUTBOX_STATUS,
} from '../db/schema/outbox-events.schema';
import { deterministicJobId } from '../queues/job-id.util';
import { QueueProducerService } from '../queues/queue-producer.service';
import { resolveQueueDriver } from '../queues/queues.tokens';
import { OUTBOX_ROUTING } from './outbox-routing';
import { OutboxRepository } from './outbox.repository';

export const OUTBOX_BATCH_SIZE = 50;
export const OUTBOX_MAX_ATTEMPTS = 10;
const OUTBOX_POLL_INTERVAL_MS = 2_000;
const OUTBOX_BACKOFF_BASE_MS = 2_000;

/**
 * Publishes committed outbox rows to BullMQ.
 *
 * Each batch is claimed with FOR UPDATE SKIP LOCKED inside one transaction, so
 * two app instances never publish the same event. The deterministic jobId makes
 * a re-publish (after a crash before the commit) a no-op on the queue side.
 */
@Injectable()
export class OutboxRelayService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxRelayService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly repository: OutboxRepository,
    private readonly producer: QueueProducerService,
  ) {}

  onModuleInit(): void {
    if (resolveQueueDriver() !== 'bullmq') {
      return;
    }
    this.timer = setInterval(() => {
      void this.publishPendingBatch();
    }, OUTBOX_POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Runs one relay batch. Public so tests can drain deterministically. */
  async publishPendingBatch(now: Date = new Date()): Promise<number> {
    if (this.running) {
      return 0;
    }
    this.running = true;

    try {
      return await this.repository.transaction(async (tx) => {
        const events = await this.repository.claimPending(
          OUTBOX_BATCH_SIZE,
          now,
          tx,
        );
        let published = 0;

        for (const event of events) {
          const routes = OUTBOX_ROUTING[event.eventType] ?? [];
          let failed = false;

          for (const route of routes) {
            try {
              await this.producer.enqueue(
                route.queue,
                route.jobName,
                {
                  eventId: event.id,
                  eventType: event.eventType,
                  aggregateId: event.aggregateId,
                  ...event.payload,
                },
                {
                  jobId: deterministicJobId(
                    route.queue,
                    event.eventType,
                    event.aggregateId,
                    event.dedupeKey,
                  ),
                },
              );
            } catch (error: unknown) {
              failed = true;
              await this.recordFailure(
                event.id,
                event.attempts,
                error,
                now,
                tx,
              );
              this.logger.error(
                `Falha ao publicar evento ${event.id} (${event.eventType}): ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
              break;
            }
          }

          if (!failed) {
            await this.repository.markPublished(event.id, now, tx);
            published += 1;
          }
        }

        return published;
      });
    } catch (error: unknown) {
      this.logger.error(
        `Erro ao executar o relay da outbox: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async recordFailure(
    id: string,
    previousAttempts: number,
    error: unknown,
    now: Date,
    tx: DbExecutor,
  ): Promise<void> {
    const attempts = previousAttempts + 1;
    const exhausted = attempts >= OUTBOX_MAX_ATTEMPTS;
    const delay = OUTBOX_BACKOFF_BASE_MS * 2 ** Math.min(attempts, 8);
    if (exhausted) {
      this.logger.error(
        `Evento ${id} marcado como FAILED após ${attempts} tentativas de publicação.`,
      );
    }
    await this.repository.markFailed(
      id,
      {
        attempts,
        availableAt: new Date(now.getTime() + delay),
        lastError:
          error instanceof Error
            ? error.message
            : 'Falha desconhecida ao publicar',
        status: exhausted ? FAILED_OUTBOX_STATUS : PENDING_OUTBOX_STATUS,
      },
      tx,
    );
  }
}
