import { Injectable, Logger } from '@nestjs/common';
import { JobContext } from '../../queues/queue-handler.registry';
import {
  MANUAL_RECONCILIATION_TRIGGER,
  ReconciliationTrigger,
  SCHEDULE_RECONCILIATION_TRIGGER,
} from '../../db/schema/reconciliation-runs.schema';
import { ReconciliationService } from '../reconciliation.service';

export interface ReconciliationJobData {
  currency: string;
  trigger?: ReconciliationTrigger;
  triggeredBy?: string | null;
}

/** Daily reconciliation of one currency. Idempotent per currency/day. */
@Injectable()
export class ReconciliationHandler {
  private readonly logger = new Logger(ReconciliationHandler.name);

  constructor(private readonly service: ReconciliationService) {}

  async handle(
    data: Record<string, unknown>,
    _context: JobContext,
  ): Promise<void> {
    const { currency, trigger, triggeredBy } =
      data as unknown as ReconciliationJobData;

    const outcome = await this.service.run({
      currency,
      trigger: trigger ?? SCHEDULE_RECONCILIATION_TRIGGER,
      triggeredBy: triggeredBy ?? null,
    });

    if (!outcome) {
      this.logger.debug(
        `Conciliação de ${currency} já executada hoje; ignorando reexecução.`,
      );
      return;
    }

    if (!outcome.result.ok) {
      this.logger.warn(
        `Conciliação de ${currency} encontrou ${outcome.result.violations.length} violação(ões).`,
      );
    }

    if (trigger === MANUAL_RECONCILIATION_TRIGGER) {
      this.logger.log(`Conciliação manual de ${currency} concluída.`);
    }
  }
}
