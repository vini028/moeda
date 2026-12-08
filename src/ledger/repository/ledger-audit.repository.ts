import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { accounts, type AccountType } from '../../db/schema/accounts.schema';
import { ACTIVE_HOLD_STATUS, holds } from '../../db/schema/holds.schema';
import { ledgerPostings } from '../../db/schema/ledger-postings.schema';
import {
  RESERVE_DEPOSIT_TYPE,
  RESERVE_WITHDRAWAL_TYPE,
  reserveEntries,
} from '../../db/schema/reserve-entries.schema';
import { reserves } from '../../db/schema/reserves.schema';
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

export interface ReserveAggregateRow {
  currency: string;
  balance: string;
  deposits: string;
  withdrawals: string;
}

export interface HoldLockedRow {
  accountId: string;
  lockedBalance: string;
  activeHoldRemaining: string;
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

  /**
   * Reserve balance alongside the net of its immutable entries. A correct
   * projection always has `balance = deposits − withdrawals`.
   */
  async getReserveAggregate(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<ReserveAggregateRow | null> {
    const [row] = await executor
      .select({
        currency: reserves.currency,
        balance: reserves.balance,
        deposits: sql<string>`coalesce(sum(${reserveEntries.amount}) filter (where ${reserveEntries.type} = ${RESERVE_DEPOSIT_TYPE}), 0)::text`,
        withdrawals: sql<string>`coalesce(sum(${reserveEntries.amount}) filter (where ${reserveEntries.type} = ${RESERVE_WITHDRAWAL_TYPE}), 0)::text`,
      })
      .from(reserves)
      .leftJoin(reserveEntries, eq(reserveEntries.currency, reserves.currency))
      .where(eq(reserves.currency, currency))
      .groupBy(reserves.currency, reserves.balance);

    return row ?? null;
  }

  /**
   * `locked_balance` per account next to the remaining amount of its ACTIVE
   * holds. They must be equal for every USER account.
   */
  getHoldLockedAggregates(
    currency: string,
    executor: DbExecutor = this.db,
  ): Promise<HoldLockedRow[]> {
    return executor
      .select({
        accountId: accounts.id,
        lockedBalance: accounts.lockedBalance,
        activeHoldRemaining: sql<string>`coalesce(sum(${holds.amount} - ${holds.releasedAmount} - ${holds.capturedAmount}) filter (where ${holds.status} = ${ACTIVE_HOLD_STATUS}), 0)::text`,
      })
      .from(accounts)
      .leftJoin(
        holds,
        and(
          eq(holds.accountId, accounts.id),
          eq(holds.status, ACTIVE_HOLD_STATUS),
        ),
      )
      .where(and(eq(accounts.currency, currency), eq(accounts.type, 'USER')))
      .groupBy(accounts.id, accounts.lockedBalance)
      .orderBy(asc(accounts.id));
  }
}
