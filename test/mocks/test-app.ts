import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../../src/app.module';
import { UsersRepository } from '../../src/users/repository/users.repository';
import { AccountsRepository } from '../../src/accounts/repository/accounts.repository';
import { LedgerRepository } from '../../src/ledger/repository/ledger.repository';
import { LedgerAuditRepository } from '../../src/ledger/repository/ledger-audit.repository';
import { IdempotencyRepository } from '../../src/common/idempotency/idempotency.repository';
import { ReservesRepository } from '../../src/reserves/repository/reserves.repository';
import { HoldsRepository } from '../../src/holds/repository/holds.repository';
import { OutboxRepository } from '../../src/outbox/outbox.repository';
import { OutboxRelayService } from '../../src/outbox/outbox-relay.service';
import { SettlementsRepository } from '../../src/settlements/repository/settlements.repository';
import { ReconciliationRepository } from '../../src/reconciliation/repository/reconciliation.repository';
import { WebhooksRepository } from '../../src/webhooks/repository/webhooks.repository';
import { DNS_LOOKUP } from '../../src/webhooks/ssrf/webhook-url.validator';
import { WebhookTransport } from '../../src/webhooks/transport/webhook.transport';
import { NotificationsRepository } from '../../src/notifications/repository/notifications.repository';
import { QueueHandlerRegistry } from '../../src/queues/queue-handler.registry';
import {
  QUEUE_DEFINITIONS,
  type QueueName,
} from '../../src/queues/queue.constants';
import { QUEUE_BACKEND } from '../../src/queues/queues.tokens';
import {
  InMemoryAccountsRepository,
  InMemoryHoldsRepository,
  InMemoryIdempotencyRepository,
  InMemoryLedgerAuditRepository,
  InMemoryLedgerRepository,
  InMemoryNotificationsRepository,
  InMemoryOutboxRepository,
  InMemoryReconciliationRepository,
  InMemoryReservesRepository,
  InMemorySettlementsRepository,
  InMemoryUsersRepository,
  InMemoryWebhooksRepository,
} from './in-memory-repositories';

export interface RecordedJob {
  queue: string;
  name: string;
  data: Record<string, unknown>;
  options: { jobId?: string; delay?: number };
}

/** Deterministic queue double: dedupes by jobId and drains synchronously through the real handler registry. */
export class InMemoryQueue {
  readonly jobs: RecordedJob[] = [];
  private readonly seen = new Set<string>();
  constructor(private readonly registry: QueueHandlerRegistry) {}
  enqueue(
    queue: string,
    name: string,
    data: Record<string, unknown>,
    options: RecordedJob['options'] = {},
  ): Promise<string | undefined> {
    if (options.jobId) {
      if (this.seen.has(options.jobId)) return Promise.resolve(undefined);
      this.seen.add(options.jobId);
    }
    this.jobs.push({ queue, name, data, options });
    return Promise.resolve(options.jobId);
  }
  upsertScheduler(): Promise<void> {
    return Promise.resolve();
  }
  getStats(): Promise<never[]> {
    return Promise.resolve([] as never[]);
  }
  async drain(): Promise<void> {
    while (this.jobs.length > 0) {
      const job = this.jobs.shift()!;
      const attempts = QUEUE_DEFINITIONS[job.queue as QueueName]?.attempts ?? 1;
      let lastError: unknown;
      for (let attemptsMade = 0; attemptsMade < attempts; attemptsMade++) {
        try {
          await this.registry.dispatch(job.queue, job.name, job.data, {
            attemptsMade,
            attempts,
          });
          lastError = undefined;
          break;
        } catch (err) {
          lastError = err;
        }
      }
      if (lastError) throw lastError;
    }
  }
}

export class RecordingWebhookTransport {
  readonly sent: Array<{
    url: string;
    body: string;
    headers: Record<string, string>;
  }> = [];
  statusCode = 200;
  failNext = 0;
  async send(url: string, body: string, headers: Record<string, string>) {
    this.sent.push({ url, body, headers });
    if (this.failNext > 0) {
      this.failNext--;
      return { statusCode: 500 };
    }
    return { statusCode: this.statusCode };
  }
}

export interface TestAppContext {
  app: INestApplication;
  usersRepository: InMemoryUsersRepository;
  accountsRepository: InMemoryAccountsRepository;
  ledgerRepository: InMemoryLedgerRepository;
  ledgerAuditRepository: InMemoryLedgerAuditRepository;
  idempotencyRepository: InMemoryIdempotencyRepository;
  reservesRepository: InMemoryReservesRepository;
  holdsRepository: InMemoryHoldsRepository;
  outboxRepository: InMemoryOutboxRepository;
  settlementsRepository: InMemorySettlementsRepository;
  reconciliationRepository: InMemoryReconciliationRepository;
  webhooksRepository: InMemoryWebhooksRepository;
  notificationsRepository: InMemoryNotificationsRepository;
  queue: InMemoryQueue;
  webhookTransport: RecordingWebhookTransport;
  outboxRelay: OutboxRelayService;
  drainAll: () => Promise<void>;
}

export async function createTestApp(): Promise<TestAppContext> {
  const useRealDb = process.env.E2E_USE_REAL_DB === 'true';
  const accountsRepository = new InMemoryAccountsRepository();
  const usersRepository = new InMemoryUsersRepository(accountsRepository);
  const ledgerRepository = new InMemoryLedgerRepository();
  const idempotencyRepository = new InMemoryIdempotencyRepository();
  const reservesRepository = new InMemoryReservesRepository();
  const holdsRepository = new InMemoryHoldsRepository();
  const outboxRepository = new InMemoryOutboxRepository();
  const settlementsRepository = new InMemorySettlementsRepository();
  const reconciliationRepository = new InMemoryReconciliationRepository(
    accountsRepository,
  );
  const notificationsRepository = new InMemoryNotificationsRepository();
  const webhooksRepository = new InMemoryWebhooksRepository(outboxRepository);
  const ledgerAuditRepository = new InMemoryLedgerAuditRepository(
    accountsRepository,
    ledgerRepository,
    reservesRepository,
    holdsRepository,
  );
  const webhookTransport = new RecordingWebhookTransport();

  const builder = Test.createTestingModule({ imports: [AppModule] });

  if (!useRealDb) {
    builder
      .overrideProvider(UsersRepository)
      .useValue(usersRepository)
      .overrideProvider(AccountsRepository)
      .useValue(accountsRepository)
      .overrideProvider(LedgerRepository)
      .useValue(ledgerRepository)
      .overrideProvider(LedgerAuditRepository)
      .useValue(ledgerAuditRepository)
      .overrideProvider(IdempotencyRepository)
      .useValue(idempotencyRepository)
      .overrideProvider(ReservesRepository)
      .useValue(reservesRepository)
      .overrideProvider(HoldsRepository)
      .useValue(holdsRepository)
      .overrideProvider(OutboxRepository)
      .useValue(outboxRepository)
      .overrideProvider(SettlementsRepository)
      .useValue(settlementsRepository)
      .overrideProvider(ReconciliationRepository)
      .useValue(reconciliationRepository)
      .overrideProvider(WebhooksRepository)
      .useValue(webhooksRepository)
      .overrideProvider(NotificationsRepository)
      .useValue(notificationsRepository)
      .overrideProvider(ReconciliationRepository)
      .useValue(reconciliationRepository)
      .overrideProvider(WebhooksRepository)
      .useValue(webhooksRepository);
  }

  // Test seams that must never reach the outside world, in any mode.
  builder
    .overrideProvider(DNS_LOOKUP)
    .useValue(async () => [{ address: '93.184.216.34', family: 4 }])
    .overrideProvider(WebhookTransport)
    .useValue(webhookTransport);

  const moduleFixture: TestingModule = await builder.compile();

  if (useRealDb) {
    const db = moduleFixture.get<{
      transaction: <T>(
        cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>,
      ) => Promise<T>;
    }>('DrizzleDatabase');
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(
        sql`TRUNCATE TABLE webhook_deliveries, webhook_endpoints, user_notifications, reconciliation_runs, settlements, outbox_events, idempotency_keys, holds, reserve_entries, reserves, ledger_postings, journal_entries, accounts, users CASCADE`,
      );
    });
  }

  const registry = moduleFixture.get(QueueHandlerRegistry);
  const queue = new InMemoryQueue(registry);
  if (!useRealDb) {
    // Replace producer behaviour by swapping its backend jobs through the queue double:
    // QueueProducerService delegates to QUEUE_BACKEND (memory). Wire drain to that backend instead.
  }
  const backend = moduleFixture.get(QUEUE_BACKEND) as unknown as {
    jobs: RecordedJob[];
  };
  const drainAll = async (): Promise<void> => {
    const relay = moduleFixture.get(OutboxRelayService);
    for (let i = 0; i < 20; i++) {
      await relay.publishPendingBatch(new Date(Date.now() + 60_000));
      // memory backend accumulates jobs; dispatch them
      const pending = backend.jobs.splice(0, backend.jobs.length);
      if (pending.length === 0) {
        const remaining = outboxRepository.events.filter(
          (e) => e.status === 'PENDING',
        ).length;
        if (remaining === 0) break;
        else continue;
      }
      for (const job of pending) {
        const attempts =
          QUEUE_DEFINITIONS[job.queue as QueueName]?.attempts ?? 1;
        let lastError: unknown;
        for (let attemptsMade = 0; attemptsMade < attempts; attemptsMade++) {
          try {
            await registry.dispatch(job.queue, job.name, job.data, {
              attemptsMade,
              attempts,
            });
            lastError = undefined;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (lastError) throw lastError;
      }
    }
  };

  const app = moduleFixture.createNestApplication();
  await app.init();
  return {
    app,
    usersRepository,
    accountsRepository,
    ledgerRepository,
    ledgerAuditRepository,
    idempotencyRepository,
    reservesRepository,
    holdsRepository,
    outboxRepository,
    settlementsRepository,
    reconciliationRepository,
    webhooksRepository,
    notificationsRepository,
    queue,
    webhookTransport,
    outboxRelay: moduleFixture.get(OutboxRelayService),
    drainAll,
  };
}
