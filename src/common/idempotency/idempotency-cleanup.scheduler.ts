import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { IdempotencyRepository } from './idempotency.repository';

/** Deletes idempotency keys past their TTL every day at 03:30. */
@Injectable()
export class IdempotencyCleanupScheduler {
  constructor(private readonly repository: IdempotencyRepository) {}

  @Cron('30 3 * * *')
  purge(): Promise<number> {
    return this.repository.purgeExpired(new Date());
  }
}
