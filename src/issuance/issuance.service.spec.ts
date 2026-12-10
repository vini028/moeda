import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Account,
  AccountsRepository,
} from '../accounts/repository/accounts.repository';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { DbExecutor } from '../db/db-executor';
import { LedgerService } from '../ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { ReservesRepository } from '../reserves/repository/reserves.repository';
import { SettlementsService } from '../settlements/settlements.service';
import { IssuanceService } from './issuance.service';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const ACCOUNT_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const SYSTEM_ID = '11111111-1111-4111-8111-111111111111';
const SETTLEMENT_ID = '44444444-4444-4444-8444-444444444444';
const TX = {} as DbExecutor;

function makeAccount(
  overrides: Partial<Account> & Pick<Account, 'id' | 'type' | 'currency'>,
): Account {
  return {
    userId: overrides.type === 'USER' ? USER_ID : null,
    balance: '0.00000000',
    lockedBalance: '0.00000000',
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(options: {
  account?: Account | null;
  systemBalance?: string;
  reserveBalance?: string;
  lockReserveError?: { code: string } | null;
}) {
  const user = options.account ?? null;
  const system = makeAccount({
    id: SYSTEM_ID,
    type: 'SYSTEM',
    currency: 'STBC',
    balance: options.systemBalance ?? '0.00000000',
  });
  const accounts = new Map<string, Account>();
  if (user) {
    accounts.set(user.id, user);
  }
  accounts.set(system.id, system);

  const lockReserve = jest.fn(async () => {
    if (options.lockReserveError) {
      throw Object.assign(
        new Error('database failure'),
        options.lockReserveError,
      );
    }
    return {
      currency: 'STBC',
      balance: options.reserveBalance ?? '0.00000000',
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
  });
  const reservesRepository = {
    lockReserve,
  } as unknown as ReservesRepository;

  const accountsRepository = {
    findById: jest.fn(async (id: string) => accounts.get(id) ?? null),
    ensureInternalAccount: jest.fn(async (type: string) =>
      type === 'SYSTEM' ? system : null,
    ),
    lockAccounts: jest.fn(async (ids: string[]) =>
      [...new Set(ids)]
        .map((id) => accounts.get(id))
        .filter((account): account is Account => Boolean(account))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ),
    updateBalances: jest.fn(
      async (id: string, next: { balance: string; lockedBalance: string }) => {
        const account = accounts.get(id);
        if (!account) {
          return null;
        }
        account.balance = next.balance;
        account.lockedBalance = next.lockedBalance;
        return account;
      },
    ),
  } as unknown as AccountsRepository;

  const recordEntry = jest.fn(async () => ({
    entry: { id: '33333333-3333-4333-8333-333333333333' },
    postings: [],
  }));
  const ledgerService = { recordEntry } as unknown as LedgerService;

  const idempotencyService = {
    run: jest.fn(async (_input, work) => {
      const result = await work(TX);
      return { replayed: false, status: result.status, body: result.body };
    }),
  } as unknown as IdempotencyService;

  const settlementsService = {
    createForJournalEntry: jest.fn(async (input) => ({
      ...input,
      id: SETTLEMENT_ID,
      status: 'PENDING',
      attempts: 0,
    })),
  } as unknown as SettlementsService;
  const outbox = {
    record: jest.fn(),
  } as unknown as OutboxService;

  const service = new IssuanceService(
    accountsRepository,
    reservesRepository,
    ledgerService,
    idempotencyService,
    settlementsService,
    outbox,
  );

  return {
    service,
    accounts,
    recordEntry,
    lockReserve,
    settlementsService,
    outbox,
  };
}

function fundedAccount(overrides: Partial<Account> = {}): Account {
  return makeAccount({
    id: ACCOUNT_ID,
    type: 'USER',
    currency: 'STBC',
    balance: '0.00000000',
    ...overrides,
  });
}

describe('IssuanceService', () => {
  it('emite com lastro suficiente, atualiza saldos e registra a perna dupla', async () => {
    const { service, accounts, recordEntry } = buildService({
      account: fundedAccount(),
      reserveBalance: '1.00000001',
    });

    const result = await service.mint(USER_ID, 'key-mint-1', {
      accountId: ACCOUNT_ID,
      amount: '0.00000001',
      description: 'Emissão de teste',
      reference: 'ref-mint',
    });

    expect(accounts.get(ACCOUNT_ID)?.balance).toBe('0.00000001');
    expect(accounts.get(SYSTEM_ID)?.balance).toBe('-0.00000001');
    expect(result.body.availableBacking).toBe('1.00000000');
    expect(result.body.account.balance).toBe('0.00000001');
    expect(recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'mint',
        reference: 'ref-mint',
        idempotencyKey: 'key-mint-1',
        legs: [
          { accountId: SYSTEM_ID, amount: '0.00000001', type: 'debit' },
          { accountId: ACCOUNT_ID, amount: '0.00000001', type: 'credit' },
        ],
      }),
      TX,
    );
    expect(JSON.stringify(result.body)).not.toContain('bigint');
  });

  it('emissão acima do lastro disponível retorna 409', async () => {
    const { service } = buildService({
      account: fundedAccount(),
      reserveBalance: '0.00000000',
    });

    await expect(
      service.mint(USER_ID, 'key-mint-2', {
        accountId: ACCOUNT_ID,
        amount: '0.00000001',
        description: 'Emissão sem lastro',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('conta inexistente retorna 404', async () => {
    const { service } = buildService({ account: null });

    await expect(
      service.mint(USER_ID, 'key-mint-3', {
        accountId: ACCOUNT_ID,
        amount: '0.00000001',
        description: 'Conta inexistente',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('conta não-USER retorna 400', async () => {
    const { service } = buildService({
      account: makeAccount({
        id: ACCOUNT_ID,
        type: 'SYSTEM',
        currency: 'STBC',
      }),
    });

    await expect(
      service.mint(USER_ID, 'key-mint-4', {
        accountId: ACCOUNT_ID,
        amount: '0.00000001',
        description: 'Conta interna',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('conta inativa retorna 400', async () => {
    const { service } = buildService({
      account: fundedAccount({ status: 'INACTIVE' }),
    });

    await expect(
      service.mint(USER_ID, 'key-mint-5', {
        accountId: ACCOUNT_ID,
        amount: '0.00000001',
        description: 'Conta inativa',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('queima respeitando o saldo disponível e informa o lastro restante', async () => {
    const { service, accounts } = buildService({
      account: fundedAccount({
        balance: '1.00000000',
        lockedBalance: '0.00000001',
      }),
      systemBalance: '-1.00000000',
      reserveBalance: '5.00000000',
    });

    const result = await service.burn(USER_ID, 'key-burn-1', {
      accountId: ACCOUNT_ID,
      amount: '0.99999999',
      description: 'Queima de teste',
    });

    expect(accounts.get(ACCOUNT_ID)?.balance).toBe('0.00000001');
    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.00000001');
    expect(accounts.get(SYSTEM_ID)?.balance).toBe('-0.00000001');
    expect(result.body.availableBacking).toBe('4.99999999');
  });

  it('queima acima do disponível considerando lockedBalance retorna 400', async () => {
    const { service } = buildService({
      account: fundedAccount({
        balance: '1.00000000',
        lockedBalance: '0.00000001',
      }),
      systemBalance: '-1.00000000',
      reserveBalance: '5.00000000',
    });

    await expect(
      service.burn(USER_ID, 'key-burn-2', {
        accountId: ACCOUNT_ID,
        amount: '1.00000000',
        description: 'Queima acima do saldo',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('usa a moeda da conta para travar a reserva', async () => {
    const { service, lockReserve } = buildService({
      account: fundedAccount({ currency: 'STBC' }),
      reserveBalance: '1.00000000',
    });

    await service.mint(USER_ID, 'key-mint-6', {
      accountId: ACCOUNT_ID,
      amount: '0.00000001',
      description: 'Moeda da conta',
    });

    expect(lockReserve).toHaveBeenCalledWith('STBC', TX);
  });

  describe('mapeamento de erros PostgreSQL', () => {
    it.each([
      ['23514', ConflictException],
      ['22003', BadRequestException],
      ['40P01', ServiceUnavailableException],
    ])('código %s vira %s', async (code, exception) => {
      const { service } = buildService({
        account: fundedAccount(),
        reserveBalance: '1.00000000',
        lockReserveError: { code },
      });

      await expect(
        service.mint(USER_ID, `key-${code}`, {
          accountId: ACCOUNT_ID,
          amount: '0.00000001',
          description: 'Falha de banco',
        }),
      ).rejects.toBeInstanceOf(exception);
    });
  });
});
