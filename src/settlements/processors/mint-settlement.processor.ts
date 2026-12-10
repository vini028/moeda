import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import { QUEUE_NAMES } from '../../queues/queue.constants';
import { MintSettlementHandler } from '../handlers/mint-settlement.handler';

/** Thin adapter: the worker only translates a BullMQ job into a handler call. */
@Injectable()
export class MintSettlementProcessor implements OnModuleInit {
  constructor(
    private readonly handler: MintSettlementHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      QUEUE_NAMES.MINT_SETTLEMENT,
      'settle-mint',
      (data, context) => this.process(data, context),
    );
  }

  process(data: Record<string, unknown>, context: JobContext): Promise<void> {
    return this.handler.handle(data, context);
  }
}
