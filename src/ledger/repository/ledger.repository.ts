import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { journalEntries } from '../../db/schema/journal-entries.schema';
import { ledgerPostings } from '../../db/schema/ledger-postings.schema';

export type DbExecutor =
  | NodePgDatabase
  | Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

export type JournalEntryType =
  | 'credit'
  | 'debit'
  | 'transfer'
  | 'hold'
  | 'release'
  | 'capture';
export type LedgerPostingType = 'debit' | 'credit';

export interface CreateJournalEntryInput {
  description: string;
  type: JournalEntryType;
}

export interface CreateLedgerPostingInput {
  accountId: string;
  journalEntryId: string;
  amount: string; // numeric(36, 8) formatado
  type: LedgerPostingType;
}

@Injectable()
export class LedgerRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async createJournalEntry(
    data: CreateJournalEntryInput,
    executor: DbExecutor = this.db,
  ) {
    const [entry] = await executor
      .insert(journalEntries)
      .values({
        description: data.description,
        type: data.type,
      })
      .returning();

    return entry;
  }

  async createPostings(
    postings: CreateLedgerPostingInput[],
    executor: DbExecutor = this.db,
  ) {
    if (postings.length === 0) {
      return [];
    }

    return executor.insert(ledgerPostings).values(postings).returning();
  }

  findPostingsByAccountId(accountId: string, executor: DbExecutor = this.db) {
    return executor
      .select()
      .from(ledgerPostings)
      .where(eq(ledgerPostings.accountId, accountId));
  }

  findPostingsByJournalEntryId(
    journalEntryId: string,
    executor: DbExecutor = this.db,
  ) {
    return executor
      .select()
      .from(ledgerPostings)
      .where(eq(ledgerPostings.journalEntryId, journalEntryId));
  }
}