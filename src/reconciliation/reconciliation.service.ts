import { Injectable, NotFoundException } from '@nestjs/common';
import {
  LedgerAuditResult,
  LedgerAuditService,
} from '../ledger/ledger-audit.service';
import { OutboxService } from '../outbox/outbox.service';
import {
  MANUAL_RECONCILIATION_TRIGGER,
  ReconciliationRun,
  ReconciliationTrigger,
  SCHEDULE_RECONCILIATION_TRIGGER,
} from '../db/schema/reconciliation-runs.schema';
import { ReconciliationRepository } from './repository/reconciliation.repository';

export interface RunReconciliationInput {
  currency: string;
  trigger: ReconciliationTrigger;
  triggeredBy?: string | null;
}

export interface ReconciliationOutcome {
  run: ReconciliationRun;
  result: LedgerAuditResult;
  skipped: boolean;
}

const DAY_IN_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly repository: ReconciliationRepository,
    private readonly auditService: LedgerAuditService,
    private readonly outbox: OutboxService,
  ) {}

  /**
   * Runs the audit and persists the outcome atomically. A scheduled run is
   * skipped when the currency was already reconciled that day, so a scheduler
   * that fires twice never produces two SCHEDULE rows.
   */
  async run(
    input: RunReconciliationInput,
    now: Date = new Date(),
  ): Promise<ReconciliationOutcome | null> {
    const dayStart = startOfUtcDay(now);
    const dayEnd = new Date(dayStart.getTime() + DAY_IN_MS);

    if (input.trigger === SCHEDULE_RECONCILIATION_TRIGGER) {
      const alreadyRan = await this.repository.hasRunForDay(
        input.currency,
        dayStart,
        dayEnd,
      );
      if (alreadyRan) {
        return null;
      }
    }

    const triggeredBy =
      input.trigger === MANUAL_RECONCILIATION_TRIGGER
        ? (input.triggeredBy ?? null)
        : null;

    return this.repository.transaction(async (tx) => {
      const run = await this.repository.insert(
        {
          currency: input.currency,
          trigger: input.trigger,
          triggeredBy,
        },
        tx,
      );

      const result = await this.auditService.verifyInvariants(
        input.currency,
        tx,
      );
      const finished = await this.repository.finish(
        run.id,
        { ok: result.ok, violations: result.violations },
        tx,
      );

      if (!result.ok) {
        await this.outbox.record(
          {
            eventType: 'reconciliation.failed',
            aggregateType: 'reconciliation_run',
            aggregateId: run.id,
            dedupeKey: run.id,
            payload: {
              runId: run.id,
              currency: input.currency,
              violations: result.violations,
            },
          },
          tx,
        );
      }

      return { run: finished, result, skipped: false };
    });
  }

  list(limit: number, offset: number): Promise<ReconciliationRun[]> {
    return this.repository.list(limit, offset);
  }

  async findById(id: string): Promise<ReconciliationRun> {
    const run = await this.repository.findById(id);
    if (!run) {
      throw new NotFoundException(
        `Execução de conciliação ${id} não encontrada`,
      );
    }
    return run;
  }

  distinctCurrencies(): Promise<string[]> {
    return this.repository.distinctCurrencies();
  }
}

export function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}
