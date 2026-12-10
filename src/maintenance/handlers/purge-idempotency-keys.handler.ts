import { Injectable, Logger } from '@nestjs/common';
import { IdempotencyRepository } from '../../common/idempotency/idempotency.repository';
import { JobContext } from '../../queues/queue-handler.registry';

/** Deletes expired idempotency keys. Safe to run multiple times per day. */
@Injectable()
export class PurgeIdempotencyKeysHandler {
  private readonly logger = new Logger(PurgeIdempotencyKeysHandler.name);

  constructor(private readonly repository: IdempotencyRepository) {}

  async handle(
    _data: Record<string, unknown>,
    _context: JobContext,
  ): Promise<void> {
    const removed = await this.repository.purgeExpired(new Date());
    if (removed > 0) {
      this.logger.log(
        `${removed} chave(s) de idempotência expirada(s) removida(s).`,
      );
    }
  }
}
