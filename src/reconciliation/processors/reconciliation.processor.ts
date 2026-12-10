import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  JobContext,
  QueueHandlerRegistry,
} from '../../queues/queue-handler.registry';
import { QUEUE_NAMES, RECONCILIATION_JOB } from '../../queues/queue.constants';
import { ReconciliationHandler } from '../handlers/reconciliation.handler';

@Injectable()
export class ReconciliationProcessor implements OnModuleInit {
  constructor(
    private readonly handler: ReconciliationHandler,
    private readonly registry: QueueHandlerRegistry,
  ) {}

  onModuleInit(): void {
    const dispatch = (data: Record<string, unknown>, context: JobContext) =>
      this.handler.handle(data, context);

    this.registry.register(
      QUEUE_NAMES.RECONCILIATION,
      RECONCILIATION_JOB,
      dispatch,
    );
    // BullMQ job schedulers dispatch with the fixed name 'scheduled'.
    this.registry.register(QUEUE_NAMES.RECONCILIATION, 'scheduled', dispatch);
  }
}
