import { BadRequestException, Injectable } from '@nestjs/common';
import type { JournalEntryType } from '../db/schema/journal-entries.schema';
import type { LedgerPostingType } from '../db/schema/ledger-postings.schema';
import {
  DbExecutor,
  LedgerRepository,
} from './repository/ledger.repository';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from '../accounts/utils/decimal-amount.util';

export interface PostingLegInput {
  accountId: string;
  amount: string; // decimal positivo
  type: LedgerPostingType;
}

export interface RecordJournalEntryInput {
  description: string;
  type: JournalEntryType;
  createdBy?: string | null;
  reference?: string | null;
  idempotencyKey?: string | null;
  holdId?: string | null;
  legs: PostingLegInput[];
}

@Injectable()
export class LedgerService {
  constructor(private readonly ledgerRepository: LedgerRepository) {}

  async recordEntry(input: RecordJournalEntryInput, executor: DbExecutor) {
    if (input.legs.length < 2) {
      throw new BadRequestException(
        'Um lançamento em partidas dobradas exige ao menos 2 pernas (débito e crédito)',
      );
    }

    let totalDebits = 0n;
    let totalCredits = 0n;

    const normalizedPostings = input.legs.map((leg) => {
      const scaled = parseDecimalToScaledBigInt(leg.amount);
      if (scaled <= 0n) {
        throw new BadRequestException(
          'O valor de cada lançamento no ledger deve ser maior que zero',
        );
      }

      if (leg.type === 'debit') {
        totalDebits += scaled;
      } else {
        totalCredits += scaled;
      }

      return {
        accountId: leg.accountId,
        amount: formatScaledBigIntToDecimal(scaled),
        type: leg.type,
      };
    });

    if (totalDebits !== totalCredits) {
      throw new BadRequestException(
        'Lançamento desbalanceado: total de débitos deve ser igual ao total de créditos',
      );
    }

    const entry = await this.ledgerRepository.createJournalEntry(
      {
        description: input.description,
        type: input.type,
        createdBy: input.createdBy ?? null,
        reference: input.reference ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
        holdId: input.holdId ?? null,
      },
      executor,
    );

    const postings = await this.ledgerRepository.createPostings(
      normalizedPostings.map((posting) => ({
        ...posting,
        journalEntryId: entry.id,
      })),
      executor,
    );

    return { entry, postings };
  }
}