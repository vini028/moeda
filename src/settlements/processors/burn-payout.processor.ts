import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import { QUEUE_NAMES } from '../../queues/queue.constants';
import { BurnPayoutHandler } from '../handlers/burn-payout.handler';

@Injectable()
export class BurnPayoutProcessor implements OnModuleInit {
  constructor(
    private readonly handler: BurnPayoutHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      QUEUE_NAMES.BURN_PAYOUT,
      'settle-burn',
      (data, context) => this.process(data, context),
    );
  }

  process(data: Record<string, unknown>, context: JobContext): Promise<void> {
    return this.handler.handle(data, context);
  }
}
