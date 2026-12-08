import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { IdempotencyCleanupScheduler } from './idempotency-cleanup.scheduler';
import { IdempotencyRepository } from './idempotency.repository';
import { IdempotencyService } from './idempotency.service';

@Module({
  imports: [ScheduleModule],
  providers: [
    IdempotencyRepository,
    IdempotencyService,
    IdempotencyCleanupScheduler,
  ],
  exports: [IdempotencyRepository, IdempotencyService],
})
export class IdempotencyModule {}
