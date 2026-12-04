import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AppModule } from '../../src/app.module';
import { UsersRepository } from '../../src/users/repository/users.repository';
import { AccountsRepository } from '../../src/accounts/repository/accounts.repository';
import { LedgerRepository } from '../../src/ledger/repository/ledger.repository';
import {
  InMemoryAccountsRepository,
  InMemoryLedgerRepository,
  InMemoryUsersRepository,
} from './in-memory-repositories';

export interface TestAppContext {
  app: INestApplication;
  usersRepository: InMemoryUsersRepository;
  accountsRepository: InMemoryAccountsRepository;
  ledgerRepository: InMemoryLedgerRepository;
}

/**
 * Boots the real AppModule while swapping only the Drizzle repositories for
 * in-memory doubles. Guards, pipes, controllers and services remain real.
 *
 * Set E2E_USE_REAL_DB=true (and a migrated DATABASE_URL) to skip the overrides
 * and run against a real PostgreSQL instance; tables are truncated before each
 * app is handed to a test.
 */
export async function createTestApp(): Promise<TestAppContext> {
  const useRealDb = process.env.E2E_USE_REAL_DB === 'true';
  const usersRepository = new InMemoryUsersRepository();
  const accountsRepository = new InMemoryAccountsRepository();
  const ledgerRepository = new InMemoryLedgerRepository();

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
      .useValue(ledgerRepository);
  }

  const moduleFixture: TestingModule = await builder.compile();
  const app = moduleFixture.createNestApplication();
  await app.init();

  if (useRealDb) {
    const db = app.get<{ execute: (query: unknown) => Promise<unknown> }>(
      'DrizzleDatabase',
    );
    await db.execute(
      sql`TRUNCATE TABLE ledger_postings, journal_entries, accounts, users CASCADE`,
    );
  }

  return { app, usersRepository, accountsRepository, ledgerRepository };
}
