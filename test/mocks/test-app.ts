import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../../src/app.module';
import { UsersRepository } from '../../src/users/repository/users.repository';
import { AccountsRepository } from '../../src/accounts/repository/accounts.repository';
import { LedgerRepository } from '../../src/ledger/repository/ledger.repository';
import { LedgerAuditRepository } from '../../src/ledger/repository/ledger-audit.repository';
import {
  InMemoryAccountsRepository,
  InMemoryLedgerAuditRepository,
  InMemoryLedgerRepository,
  InMemoryUsersRepository,
} from './in-memory-repositories';

export interface TestAppContext {
  app: INestApplication;
  usersRepository: InMemoryUsersRepository;
  accountsRepository: InMemoryAccountsRepository;
  ledgerRepository: InMemoryLedgerRepository;
  ledgerAuditRepository: InMemoryLedgerAuditRepository;
}

/**
 * Boots the real AppModule while swapping only the Drizzle repositories for
 * in-memory doubles. Guards, pipes, controllers and services remain real.
 *
 * Set E2E_USE_REAL_DB=true (and a migrated DATABASE_URL) to skip the overrides
 * and run against a real PostgreSQL instance. Tables are reset before each app
 * is handed to a test; user triggers are bypassed with
 * `session_replication_role = replica` because the ledger forbids TRUNCATE.
 */
export async function createTestApp(): Promise<TestAppContext> {
  const useRealDb = process.env.E2E_USE_REAL_DB === 'true';
  const accountsRepository = new InMemoryAccountsRepository();
  const usersRepository = new InMemoryUsersRepository(accountsRepository);
  const ledgerRepository = new InMemoryLedgerRepository();
  const ledgerAuditRepository = new InMemoryLedgerAuditRepository(
    accountsRepository,
    ledgerRepository,
  );

  const builder = Test.createTestingModule({
    imports: [AppModule],
  });

  if (!useRealDb) {
    builder
      .overrideProvider(UsersRepository)
      .useValue(usersRepository)
      .overrideProvider(AccountsRepository)
      .useValue(accountsRepository)
      .overrideProvider(LedgerRepository)
      .useValue(ledgerRepository)
      .overrideProvider(LedgerAuditRepository)
      .useValue(ledgerAuditRepository);
  }

  const moduleFixture: TestingModule = await builder.compile();

  if (useRealDb) {
    const db = moduleFixture.get<{
      transaction: <T>(
        callback: (tx: {
          execute: (query: unknown) => Promise<unknown>;
        }) => Promise<T>,
      ) => Promise<T>;
    }>('DrizzleDatabase');

    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL session_replication_role = replica`);
      await tx.execute(
        sql`TRUNCATE TABLE ledger_postings, journal_entries, accounts, users CASCADE`,
      );
    });
  }

  const app = moduleFixture.createNestApplication();
  await app.init();

  return {
    app,
    usersRepository,
    accountsRepository,
    ledgerRepository,
    ledgerAuditRepository,
  };
}
