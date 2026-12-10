import { Module } from '@nestjs/common';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { QueuesModule } from '../queues/queues.module';
import { UsersModule } from '../users/users.module';
import { PurgeIdempotencyKeysHandler } from './handlers/purge-idempotency-keys.handler';
import { PurgeUserDeletionsHandler } from './handlers/purge-user-deletions.handler';
import { MaintenanceScheduler } from './maintenance.scheduler';
import { MaintenanceProcessor } from './processors/maintenance.processor';

@Module({
  imports: [IdempotencyModule, QueuesModule, UsersModule],
  providers: [
    PurgeUserDeletionsHandler,
    PurgeIdempotencyKeysHandler,
    MaintenanceProcessor,
    MaintenanceScheduler,
  ],
})
export class MaintenanceModule {}
