import { Module } from '@nestjs/common';
import { OutboxRepository } from './outbox.repository';
import { OutboxService } from './outbox.service';

/**
 * Recording side of the transactional outbox. Deliberately does NOT import the
 * queue layer, so business modules can record events without pulling in
 * QueuesModule (and its UsersModule dependency), avoiding module cycles.
 */
@Module({
  providers: [OutboxRepository, OutboxService],
  exports: [OutboxRepository, OutboxService],
})
export class OutboxModule {}
