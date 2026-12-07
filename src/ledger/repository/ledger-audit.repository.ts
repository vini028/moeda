import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq, inArray, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { accounts, type AccountType } from '../../db/schema/accounts.schema';
import { ledgerPostings } from '../../db/schema/ledger-postings.schema';
import type { DbExecutor } from './ledger.repository';

export interface AccountAggregateRow {
  id: string;
  type: AccountType;
  balance: string;
  lockedBalance: string;
  credits: string;
  debits: string;
}

export interface InvalidJournalEntryRow {
  journalEntryId: string;
  debits: string;
  credits: string;
  legs: number;
  currencies: number;
}

@Injectable()
export class LedgerAuditRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  getAccountAggregates(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<AccountAggregateRow[]> {
    return executor
      .select({
        id: accounts.id,
        type: accounts.type,
        balance: accounts.balance,
        lockedBalance: accounts.lockedBalance,
        credits: sql<string>`coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'credit'), 0)::text`,
        debits: sql<string>`coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'debit'), 0)::text`,
      })
      .from(accounts)
      .leftJoin(ledgerPostings, eq(ledgerPostings.accountId, accounts.id))
      .where(eq(accounts.currency, currency))
      .groupBy(accounts.id)
      .orderBy(asc(accounts.id));
  }

  findInvalidJournalEntries(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<InvalidJournalEntryRow[]> {
    const entriesTouchingCurrency = executor
      .select({ id: ledgerPostings.journalEntryId })
      .from(ledgerPostings)
      .innerJoin(accounts, eq(accounts.id, ledgerPostings.accountId))
      .where(eq(accounts.currency, currency));

    return executor
      .select({
        journalEntryId: ledgerPostings.journalEntryId,
        debits: sql<string>`coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'debit'), 0)::text`,
        credits: sql<string>`coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'credit'), 0)::text`,
        legs: sql<number>`count(*)::int`,
        currencies: sql<number>`count(distinct ${accounts.currency})::int`,
      })
      .from(ledgerPostings)
      .innerJoin(accounts, eq(accounts.id, ledgerPostings.accountId))
      .where(inArray(ledgerPostings.journalEntryId, entriesTouchingCurrency))
      .groupBy(ledgerPostings.journalEntryId)
      .having(
        or(
          sql`coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'debit'), 0) <> coalesce(sum(${ledgerPostings.amount}) filter (where ${ledgerPostings.type} = 'credit'), 0)`,
          sql`count(*) < 2`,
          sql`count(distinct ${accounts.currency}) > 1`,
        ),
      )
      .orderBy(asc(ledgerPostings.journalEntryId));
  }
}
