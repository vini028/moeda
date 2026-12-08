import {
  LedgerAuditService,
  type LedgerAuditResult,
} from './ledger-audit.service';
import type {
  AccountAggregateRow,
  HoldLockedRow,
  InvalidJournalEntryRow,
  LedgerAuditRepository,
  ReserveAggregateRow,
} from './repository/ledger-audit.repository';
import type { DbExecutor } from './repository/ledger.repository';

const USER_ACC_1 = '11111111-1111-4111-8111-111111111111';
const USER_ACC_2 = '22222222-2222-4222-8222-222222222222';
const SYSTEM_ACC = '33333333-3333-4333-8333-333333333333';
const ESCROW_ACC = '44444444-4444-4444-8444-444444444444';
const ENTRY_1 = '55555555-5555-4555-8555-555555555555';
const ENTRY_2 = '66666666-6666-4666-8666-666666666666';
const ENTRY_3 = '77777777-7777-4777-8777-777777777777';

function buildService(
  aggregates: AccountAggregateRow[] = [],
  invalidEntries: InvalidJournalEntryRow[] = [],
  reserve: ReserveAggregateRow | null = {
    currency: 'STBC',
    balance: '1000000.00000000',
    deposits: '1000000.00000000',
    withdrawals: '0.00000000',
  },
  holdRows: HoldLockedRow[] = [],
) {
  const getAccountAggregates = jest.fn().mockResolvedValue(aggregates);
  const findInvalidJournalEntries = jest.fn().mockResolvedValue(invalidEntries);
  const getReserveAggregate = jest.fn().mockResolvedValue(reserve);
  const getHoldLockedAggregates = jest.fn().mockResolvedValue(holdRows);

  const repository = {
    getAccountAggregates,
    findInvalidJournalEntries,
    getReserveAggregate,
    getHoldLockedAggregates,
  } as unknown as LedgerAuditRepository;

  return {
    service: new LedgerAuditService(repository),
    getAccountAggregates,
    findInvalidJournalEntries,
    getReserveAggregate,
    getHoldLockedAggregates,
  };
}

describe('LedgerAuditService', () => {
  it('retorna ok: true para estado consistente com USER, SYSTEM e ESCROW', async () => {
    const { service, getAccountAggregates, findInvalidJournalEntries } =
      buildService([
        {
          id: USER_ACC_1,
          type: 'USER',
          balance: '100.00000000',
          lockedBalance: '30.00000000',
          credits: '100.00000000',
          debits: '30.00000000',
        },
        {
          id: SYSTEM_ACC,
          type: 'SYSTEM',
          balance: '-100.00000000',
          lockedBalance: '0.00000000',
          credits: '0.00000000',
          debits: '100.00000000',
        },
        {
          id: ESCROW_ACC,
          type: 'ESCROW',
          balance: '30.00000000',
          lockedBalance: '0.00000000',
          credits: '30.00000000',
          debits: '0.00000000',
        },
      ]);

    const executor = {} as DbExecutor;
    const result = await service.verifyInvariants('STBC', executor);

    expect(result).toEqual({ ok: true, violations: [] });
    expect(getAccountAggregates).toHaveBeenCalledWith('STBC', executor);
    expect(findInvalidJournalEntries).toHaveBeenCalledWith('STBC', executor);
  });

  it('detecta account_mismatch quando saldo disponível da conta USER diverge do ledger', async () => {
    const { service } = buildService([
      {
        id: USER_ACC_1,
        type: 'USER',
        balance: '120.00000000',
        lockedBalance: '0.00000000',
        credits: '100.00000000',
        debits: '0.00000000',
      },
      {
        id: SYSTEM_ACC,
        type: 'SYSTEM',
        balance: '-120.00000000',
        lockedBalance: '0.00000000',
        credits: '0.00000000',
        debits: '120.00000000',
      },
    ]);

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'account_mismatch',
        details: {
          accountId: USER_ACC_1,
          accountType: 'USER',
          expected: '100.00000000',
          actual: '120.00000000',
        },
      }),
    );
  });

  it('detecta account_mismatch em contas SYSTEM e ESCROW divergentes', async () => {
    const { service } = buildService([
      {
        id: SYSTEM_ACC,
        type: 'SYSTEM',
        balance: '-50.00000000',
        lockedBalance: '0.00000000',
        credits: '0.00000000',
        debits: '40.00000000',
      },
      {
        id: ESCROW_ACC,
        type: 'ESCROW',
        balance: '50.00000000',
        lockedBalance: '0.00000000',
        credits: '40.00000000',
        debits: '0.00000000',
      },
    ]);

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(2);
    expect(result.violations[0]).toMatchObject({
      type: 'account_mismatch',
      details: {
        accountId: SYSTEM_ACC,
        accountType: 'SYSTEM',
        expected: '-40.00000000',
        actual: '-50.00000000',
      },
    });
    expect(result.violations[1]).toMatchObject({
      type: 'account_mismatch',
      details: {
        accountId: ESCROW_ACC,
        accountType: 'ESCROW',
        expected: '40.00000000',
        actual: '50.00000000',
      },
    });
  });

  it('detecta account_mismatch quando locked_balance é diferente de zero em ESCROW', async () => {
    const { service } = buildService([
      {
        id: ESCROW_ACC,
        type: 'ESCROW',
        balance: '10.00000000',
        lockedBalance: '10.00000000',
        credits: '10.00000000',
        debits: '0.00000000',
      },
    ]);

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'account_mismatch',
        details: expect.objectContaining({
          accountId: ESCROW_ACC,
          accountType: 'ESCROW',
          expected: '0.00000000',
          actual: '10.00000000',
        }),
      }),
    );
  });

  it('detecta global_balance quando a soma de (balance - lockedBalance) não é zero', async () => {
    const { service } = buildService([
      {
        id: USER_ACC_1,
        type: 'USER',
        balance: '10.00000000',
        lockedBalance: '0.00000000',
        credits: '10.00000000',
        debits: '0.00000000',
      },
      {
        id: SYSTEM_ACC,
        type: 'SYSTEM',
        balance: '-5.00000000',
        lockedBalance: '0.00000000',
        credits: '0.00000000',
        debits: '5.00000000',
      },
    ]);

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'global_balance',
        details: {
          currency: 'STBC',
          netBalance: '5.00000000',
        },
      }),
    );
  });

  it('detecta lançamento desbalanceado, com 1 perna e com moedas mistas', async () => {
    const { service } = buildService(
      [],
      [
        {
          journalEntryId: ENTRY_1,
          debits: '10.00000000',
          credits: '9.00000000',
          legs: 2,
          currencies: 1,
        },
        {
          journalEntryId: ENTRY_2,
          debits: '10.00000000',
          credits: '0.00000000',
          legs: 1,
          currencies: 1,
        },
        {
          journalEntryId: ENTRY_3,
          debits: '10.00000000',
          credits: '10.00000000',
          legs: 2,
          currencies: 2,
        },
      ],
    );

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.type)).toEqual([
      'unbalanced_entry',
      'unbalanced_entry',
      'insufficient_legs',
      'mixed_currency',
    ]);
    expect(result.violations[2].details).toEqual({
      journalEntryId: ENTRY_2,
      legs: 1,
    });
    expect(result.violations[3].details).toEqual({
      journalEntryId: ENTRY_3,
      currencies: 2,
    });
  });

  it('não trunca valores fracionários na menor unidade (0.00000001)', async () => {
    const { service: okService } = buildService([
      {
        id: USER_ACC_1,
        type: 'USER',
        balance: '0.00000001',
        lockedBalance: '0.00000000',
        credits: '0.00000001',
        debits: '0.00000000',
      },
      {
        id: SYSTEM_ACC,
        type: 'SYSTEM',
        balance: '-0.00000001',
        lockedBalance: '0.00000000',
        credits: '0.00000000',
        debits: '0.00000001',
      },
    ]);

    expect(await okService.verifyInvariants('STBC')).toEqual({
      ok: true,
      violations: [],
    });

    const { service: diffService } = buildService(
      [
        {
          id: USER_ACC_1,
          type: 'USER',
          balance: '0.00000002',
          lockedBalance: '0.00000000',
          credits: '0.00000001',
          debits: '0.00000000',
        },
        {
          id: USER_ACC_2,
          type: 'USER',
          balance: '0.00000000',
          lockedBalance: '0.00000000',
          credits: '0.00000000',
          debits: '0.00000000',
        },
        {
          id: SYSTEM_ACC,
          type: 'SYSTEM',
          balance: '-0.00000001',
          lockedBalance: '0.00000000',
          credits: '0.00000000',
          debits: '0.00000001',
        },
      ],
      [
        {
          journalEntryId: ENTRY_1,
          debits: '1.00000001',
          credits: '1.00000000',
          legs: 2,
          currencies: 1,
        },
      ],
    );

    const diffResult = await diffService.verifyInvariants('STBC');
    expect(diffResult.ok).toBe(false);
    expect(diffResult.violations).toContainEqual(
      expect.objectContaining({
        type: 'account_mismatch',
        details: expect.objectContaining({
          accountId: USER_ACC_1,
          expected: '0.00000001',
          actual: '0.00000002',
        }),
      }),
    );
    expect(diffResult.violations).toContainEqual(
      expect.objectContaining({
        type: 'global_balance',
        details: {
          currency: 'STBC',
          netBalance: '0.00000001',
        },
      }),
    );
    expect(diffResult.violations).toContainEqual(
      expect.objectContaining({
        type: 'unbalanced_entry',
        details: {
          journalEntryId: ENTRY_1,
          debits: '1.00000001',
          credits: '1.00000000',
        },
      }),
    );
  });

  it('produz details 100% serializável com JSON.stringify (sem bigint)', async () => {
    const { service } = buildService(
      [
        {
          id: USER_ACC_1,
          type: 'USER',
          balance: '2.00000000',
          lockedBalance: '0.00000000',
          credits: '1.00000000',
          debits: '0.00000000',
        },
      ],
      [
        {
          journalEntryId: ENTRY_1,
          debits: '1.00000000',
          credits: '0.50000000',
          legs: 1,
          currencies: 2,
        },
      ],
    );

    const result: LedgerAuditResult = await service.verifyInvariants('STBC');
    const serialized = JSON.stringify(result);
    const parsed = JSON.parse(serialized) as LedgerAuditResult;

    expect(parsed).toEqual(result);
    expect(parsed.ok).toBe(false);
    expect(parsed.violations.length).toBeGreaterThan(0);
  });

  it('detecta reserve_mismatch quando o saldo da reserva diverge das movimentações', async () => {
    const { service } = buildService([], [], {
      currency: 'STBC',
      balance: '90.00000000',
      deposits: '100.00000000',
      withdrawals: '0.00000000',
    });

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'reserve_mismatch',
        details: {
          currency: 'STBC',
          expected: '100.00000000',
          actual: '90.00000000',
        },
      }),
    );
  });

  it('detecta reserve_shortfall quando o lastro é inferior à emissão líquida', async () => {
    const { service } = buildService(
      [
        {
          id: SYSTEM_ACC,
          type: 'SYSTEM',
          balance: '-120.00000000',
          lockedBalance: '0.00000000',
          credits: '0.00000000',
          debits: '120.00000000',
        },
      ],
      [],
      {
        currency: 'STBC',
        balance: '100.00000000',
        deposits: '100.00000000',
        withdrawals: '0.00000000',
      },
    );

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'reserve_shortfall',
        details: {
          currency: 'STBC',
          reserveBalance: '100.00000000',
          netIssuance: '120.00000000',
        },
      }),
    );
  });

  it('detecta locked_mismatch quando locked_balance diverge dos holds ativos', async () => {
    const { service } = buildService(
      [
        {
          id: USER_ACC_1,
          type: 'USER',
          balance: '100.00000000',
          lockedBalance: '40.00000000',
          credits: '100.00000000',
          debits: '0.00000000',
        },
      ],
      [],
      {
        currency: 'STBC',
        balance: '1000000.00000000',
        deposits: '1000000.00000000',
        withdrawals: '0.00000000',
      },
      [
        {
          accountId: USER_ACC_1,
          lockedBalance: '40.00000000',
          activeHoldRemaining: '30.00000000',
        },
      ],
    );

    const result = await service.verifyInvariants('STBC');

    expect(result.ok).toBe(false);
    expect(result.violations).toContainEqual(
      expect.objectContaining({
        type: 'locked_mismatch',
        details: {
          accountId: USER_ACC_1,
          expected: '30.00000000',
          actual: '40.00000000',
        },
      }),
    );
  });
});
