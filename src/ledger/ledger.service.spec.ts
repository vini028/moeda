import { BadRequestException } from '@nestjs/common';
import { LedgerService } from './ledger.service';
import {
  DbExecutor,
  LedgerRepository,
} from './repository/ledger.repository';

const ACCOUNT_A = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const ACCOUNT_B = '9c3e1a4b-2d5f-4e78-9a1b-3c4d5e6f7a8b';
const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const EXECUTOR = {} as DbExecutor;

function buildService() {
  const createJournalEntry = jest.fn().mockResolvedValue({
    id: ENTRY_ID,
    description: 'teste',
    type: 'transfer',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  });
  const createPostings = jest.fn().mockImplementation(async (postings) =>
    postings.map((posting: Record<string, string>, index: number) => ({
      id: `22222222-2222-4222-8222-22222222222${index + 1}`,
      ...posting,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    })),
  );

  const repository = {
    createJournalEntry,
    createPostings,
  } as unknown as LedgerRepository;

  return {
    service: new LedgerService(repository),
    createJournalEntry,
    createPostings,
  };
}

describe('LedgerService', () => {
  it('rejeita lançamento com menos de 2 pernas', async () => {
    const { service, createJournalEntry } = buildService();

    await expect(
      service.recordEntry(
        {
          description: 'uma perna',
          type: 'transfer',
          legs: [{ accountId: ACCOUNT_A, amount: '10.00000000', type: 'credit' }],
        },
        EXECUTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createJournalEntry).not.toHaveBeenCalled();
  });

  it('rejeita perna com valor zero ou negativo', async () => {
    const { service, createJournalEntry } = buildService();

    await expect(
      service.recordEntry(
        {
          description: 'valor inválido',
          type: 'transfer',
          legs: [
            { accountId: ACCOUNT_A, amount: '0', type: 'debit' },
            { accountId: ACCOUNT_B, amount: '0', type: 'credit' },
          ],
        },
        EXECUTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createJournalEntry).not.toHaveBeenCalled();
  });

  it('rejeita lançamento desbalanceado', async () => {
    const { service, createJournalEntry, createPostings } = buildService();

    await expect(
      service.recordEntry(
        {
          description: 'desbalanceado',
          type: 'transfer',
          legs: [
            { accountId: ACCOUNT_A, amount: '10.00000000', type: 'debit' },
            { accountId: ACCOUNT_B, amount: '9.99999999', type: 'credit' },
          ],
        },
        EXECUTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createJournalEntry).not.toHaveBeenCalled();
    expect(createPostings).not.toHaveBeenCalled();
  });

  it.each(['mint', 'burn', 'transfer', 'hold', 'release', 'capture'] as const)(
    'registra entrada %s balanceada com pelo menos 2 pernas',
    async (type) => {
      const { service, createJournalEntry, createPostings } = buildService();

      const result = await service.recordEntry(
        {
          description: `lançamento ${type}`,
          type,
          legs: [
            { accountId: ACCOUNT_A, amount: '12.34000000', type: 'debit' },
            { accountId: ACCOUNT_B, amount: '12.34000000', type: 'credit' },
          ],
        },
        EXECUTOR,
      );

      expect(createJournalEntry).toHaveBeenCalledWith(
        {
          description: `lançamento ${type}`,
          type,
          createdBy: null,
          reference: null,
          idempotencyKey: null,
          holdId: null,
        },
        EXECUTOR,
      );
      expect(createPostings).toHaveBeenCalledWith(
        [
          {
            accountId: ACCOUNT_A,
            amount: '12.34000000',
            type: 'debit',
            journalEntryId: ENTRY_ID,
          },
          {
            accountId: ACCOUNT_B,
            amount: '12.34000000',
            type: 'credit',
            journalEntryId: ENTRY_ID,
          },
        ],
        EXECUTOR,
      );
      expect(result.entry.id).toBe(ENTRY_ID);
      expect(result.postings).toHaveLength(2);
    },
  );

  it('registra o ator que originou o lançamento', async () => {
    const { service, createJournalEntry } = buildService();

    await service.recordEntry(
      {
        description: 'lançamento com ator',
        type: 'transfer',
        createdBy: '550e8400-e29b-41d4-a716-446655440000',
        legs: [
          { accountId: ACCOUNT_A, amount: '1.00000000', type: 'debit' },
          { accountId: ACCOUNT_B, amount: '1.00000000', type: 'credit' },
        ],
      },
      EXECUTOR,
    );

    expect(createJournalEntry).toHaveBeenCalledWith(
      {
        description: 'lançamento com ator',
        type: 'transfer',
        createdBy: '550e8400-e29b-41d4-a716-446655440000',
        reference: null,
        idempotencyKey: null,
        holdId: null,
      },
      EXECUTOR,
    );
  });

  it('normaliza a escala para numeric(36,8) antes de persistir', async () => {
    const { service, createPostings } = buildService();

    await service.recordEntry(
      {
        description: 'normalização',
        type: 'transfer',
        legs: [
          { accountId: ACCOUNT_A, amount: '10.5', type: 'debit' },
          { accountId: ACCOUNT_B, amount: '10.50000000', type: 'credit' },
        ],
      },
      EXECUTOR,
    );

    expect(createPostings).toHaveBeenCalledWith(
      [
        {
          accountId: ACCOUNT_A,
          amount: '10.50000000',
          type: 'debit',
          journalEntryId: ENTRY_ID,
        },
        {
          accountId: ACCOUNT_B,
          amount: '10.50000000',
          type: 'credit',
          journalEntryId: ENTRY_ID,
        },
      ],
      EXECUTOR,
    );
  });
});
