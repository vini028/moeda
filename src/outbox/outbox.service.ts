import { Injectable } from '@nestjs/common';
import { DbExecutor } from '../db/db-executor';
import { OutboxEventType } from '../db/schema/outbox-events.schema';
import { InsertOutboxEventInput, OutboxRepository } from './outbox.repository';

export interface RecordOutboxEventInput extends Omit<
  InsertOutboxEventInput,
  'eventType'
> {
  eventType: OutboxEventType;
}

/**
 * Records a domain event inside the caller's business transaction. Because the
 * relay only sees committed rows, a rolled-back operation can never emit an
 * event and a replay (which does not re-run `work`) cannot emit a second one.
 */
@Injectable()
export class OutboxService {
  constructor(private readonly repository: OutboxRepository) {}

  record(input: RecordOutboxEventInput, tx: DbExecutor): Promise<unknown> {
    return this.repository.insert(input, tx);
  }
}
