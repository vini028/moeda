import { Module } from '@nestjs/common';
import { QueuesModule } from '../queues/queues.module';
import { OutboxRelayService } from './outbox-relay.service';
import { OutboxModule } from './outbox.module';

/**
 * Publishing side of the outbox: the relay polls committed rows and enqueues
 * deterministic jobs. Kept apart from OutboxModule so recording has no queue
 * dependency.
 */
@Module({
  imports: [OutboxModule, QueuesModule],
  providers: [OutboxRelayService],
  exports: [OutboxRelayService],
})
export class OutboxRelayModule {}
