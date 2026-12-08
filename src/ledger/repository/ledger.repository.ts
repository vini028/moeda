import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import type { JournalEntryType } from '../../db/schema/journal-entries.schema';
import { journalEntries } from '../../db/schema/journal-entries.schema';
import type { LedgerPostingType } from '../../db/schema/ledger-postings.schema';
import { ledgerPostings } from '../../db/schema/ledger-postings.schema';

export type { DbExecutor };

export interface CreateJournalEntryInput {
  description: string;
  type: JournalEntryType;
  createdBy?: string | null;
  reference?: string | null;
  idempotencyKey?: string | null;
  holdId?: string | null;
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
        createdBy: data.createdBy ?? null,
        reference: data.reference ?? null,
        idempotencyKey: data.idempotencyKey ?? null,
        holdId: data.holdId ?? null,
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
