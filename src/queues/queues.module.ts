import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { UsersModule } from '../users/users.module';
import { BullmqQueueBackend } from './bullmq-queue.backend';
import { MemoryQueueBackend } from './memory-queue.backend';
import { QueueHandlerRegistry } from './queue-handler.registry';
import { QueueProducerService } from './queue-producer.service';
import { QueueStatsService } from './queue-stats.service';
import { QueueWorkersService } from './queue-workers.service';
import { QueuesController } from './queues.controller';
import {
  QUEUE_BACKEND,
  QUEUE_DRIVER,
  resolveQueueDriver,
} from './queues.tokens';

@Module({
  imports: [UsersModule, JwtConfigModule],
  controllers: [QueuesController],
  providers: [
    QueueHandlerRegistry,
    BullmqQueueBackend,
    MemoryQueueBackend,
    {
      provide: QUEUE_DRIVER,
      useFactory: resolveQueueDriver,
    },
    {
      provide: QUEUE_BACKEND,
      inject: [QUEUE_DRIVER, BullmqQueueBackend, MemoryQueueBackend],
      useFactory: (
        driver: string,
        bullmq: BullmqQueueBackend,
        memory: MemoryQueueBackend,
      ) => (driver === 'bullmq' ? bullmq : memory),
    },
    QueueProducerService,
    QueueWorkersService,
    QueueStatsService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    QueueHandlerRegistry,
    QueueProducerService,
    QueueWorkersService,
    QueueStatsService,
  ],
})
export class QueuesModule {}
