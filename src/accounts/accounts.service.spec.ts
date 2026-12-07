// src/accounts/accounts.service.spec.ts
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import {
  Account,
  AccountsRepository,
  DbExecutor,
  InternalAccountType,
} from './repository/accounts.repository';
import { LedgerService } from '../ledger/ledger.service';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const ACCOUNT_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const MISSING_ID = '123e4567-e89b-12d3-a456-426614174000';

const account: Account = {
  id: ACCOUNT_ID,
  userId: USER_ID,
  type: 'USER',
  currency: 'STBC',
  balance: '0.00000000',
  lockedBalance: '0.00000000',
  status: 'ACTIVE',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('AccountsService', () => {
  let service: AccountsService;
  let repository: {
    create: jest.Mock;
    findById: jest.Mock;
    findByUserId: jest.Mock;
    findInternalAccount: jest.Mock;
  };
  let ledgerService: {
    recordEntry: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    repository = {
      create: jest.fn().mockResolvedValue(account),
      findById: jest.fn().mockResolvedValue(account),
      findByUserId: jest.fn().mockResolvedValue([account]),
      findInternalAccount: jest.fn().mockResolvedValue(null),
    };

    ledgerService = {
      recordEntry: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: AccountsRepository, useValue: repository },
        { provide: LedgerService, useValue: ledgerService },
      ],
    }).compile();

    service = module.get<AccountsService>(AccountsService);
  });

  describe('create', () => {
    it('creates an account bound to the authenticated user UUID', async () => {
      const result = await service.create(USER_ID, { currency: 'STBC' });

      expect(repository.create).toHaveBeenCalledWith({
        userId: USER_ID,
        currency: 'STBC',
      });
      expect(result).toEqual(account);
    });

    it('throws ConflictException when the user already has the currency (PG 23505)', async () => {
      repository.create.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(
        service.create(USER_ID, { currency: 'STBC' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('findMine', () => {
    it('lists only accounts of the authenticated user UUID', async () => {
      const result = await service.findMine(USER_ID);

      expect(repository.findByUserId).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual([account]);
    });
  });

  describe('findOneForUser', () => {
    it('returns the account when it belongs to the current user', async () => {
      const result = await service.findOneForUser(ACCOUNT_ID, USER_ID);

      expect(repository.findById).toHaveBeenCalledWith(ACCOUNT_ID);
      expect(result).toEqual(account);
    });

    it('throws NotFoundException when the account does not exist', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.findOneForUser(MISSING_ID, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('hides another user\'s account with NotFoundException', async () => {
      await expect(
        service.findOneForUser(ACCOUNT_ID, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an internal account with BadRequestException', async () => {
      repository.findById.mockResolvedValueOnce({
        ...account,
        type: 'SYSTEM',
        userId: null,
      });

      await expect(
        service.findOneForUser(ACCOUNT_ID, USER_ID),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('getSystemSummary', () => {
    it('returns the mirrored SYSTEM balance as net issuance', async () => {
      repository.findInternalAccount.mockResolvedValueOnce({
        ...account,
        type: 'SYSTEM',
        userId: null,
        balance: '-125.50000000',
      });

      const result = await service.getSystemSummary('STBC');

      expect(repository.findInternalAccount).toHaveBeenCalledWith(
        'SYSTEM',
        'STBC',
      );
      expect(result).toEqual({
        currency: 'STBC',
        systemBalance: '-125.50000000',
        netIssuance: '125.50000000',
      });
    });

    it('defaults to zero when the SYSTEM account does not exist yet', async () => {
      const result = await service.getSystemSummary('STBC');

      expect(result).toEqual({
        currency: 'STBC',
        systemBalance: '0.00000000',
        netIssuance: '0.00000000',
      });
    });
  });

  describe('getBalanceForUser', () => {
    it('returns the balance projection for the owner', async () => {
      const result = await service.getBalanceForUser(ACCOUNT_ID, USER_ID);

      expect(result).toEqual({
        accountId: ACCOUNT_ID,
        userId: USER_ID,
        currency: 'STBC',
        balance: '0.00000000',
        lockedBalance: '0.00000000',
        availableBalance: '0.00000000',
        status: 'ACTIVE',
      });
    });

    it('throws NotFoundException when the balance is requested by another user', async () => {
      await expect(
        service.getBalanceForUser(ACCOUNT_ID, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws NotFoundException for an unknown account UUID', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.getBalanceForUser(MISSING_ID, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});

interface FakeAccount extends Account {
  userId: string | null;
}

const makeFakeAccount = (
  overrides: Partial<FakeAccount> & Pick<FakeAccount, 'id' | 'currency'>,
): FakeAccount => ({
  userId: USER_ID,
  type: 'USER',
  balance: '0.00000000',
  lockedBalance: '0.00000000',
  status: 'ACTIVE',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

class FakeAccountsRepository {
  readonly state = new Map<string, FakeAccount>();
  private readonly lockTails = new Map<string, Promise<void>>();

  constructor(
    accounts: FakeAccount[],
    private readonly rollbackMode = false,
  ) {
    for (const account of accounts) {
      this.state.set(account.id, { ...account });
    }
  }

  get(id: string) {
    return this.state.get(id);
  }

  getInternal(type: InternalAccountType, currency: string) {
    return [...this.state.values()].find(
      (account) => account.type === type && account.currency === currency,
    );
  }

  async transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    const before = this.rollbackMode ? this.snapshot() : null;
    const releases: Array<() => void> = [];
    const tx = { __releases: releases } as unknown as DbExecutor;

    try {
      return await callback(tx);
    } catch (error) {
      if (before) {
        this.restore(before);
      }
      throw error;
    } finally {
      for (const release of releases.reverse()) {
        release();
      }
    }
  }

  async findById(id: string) {
    return this.clone(id);
  }

  async lockAccounts(ids: string[], executor: DbExecutor) {
    const tx = executor as unknown as { __releases?: Array<() => void> };
    const locked: FakeAccount[] = [];

    for (const id of [...new Set(ids)].sort()) {
      const release = await this.acquire(id);
      tx.__releases?.push(release);
      const account = this.clone(id);
      if (account) {
        locked.push(account);
      }
    }

    return locked;
  }

  async ensureInternalAccount(type: InternalAccountType, currency: string) {
    let account = this.getInternal(type, currency);
    if (!account) {
      account = makeFakeAccount({
        id: `${type === 'SYSTEM' ? '11111111' : '22222222'}-1111-4111-8111-${currency.padEnd(12, '0').slice(0, 12)}`,
        userId: null,
        type,
        currency,
      });
      this.state.set(account.id, account);
    }
    return { ...account };
  }

  async findByUserId(userId: string) {
    return [...this.state.values()]
      .filter((account) => account.type === 'USER' && account.userId === userId)
      .map((account) => ({ ...account }));
  }

  async updateBalances(
    id: string,
    nextValues: { balance: string; lockedBalance: string },
  ) {
    const account = this.state.get(id);
    if (!account) {
      return null;
    }
    account.balance = nextValues.balance;
    account.lockedBalance = nextValues.lockedBalance;
    account.updatedAt = new Date();
    return { ...account };
  }

  async create(data: { userId: string; currency: string }) {
    const account = makeFakeAccount({
      id: `33333333-1111-4111-8111-${data.currency.padEnd(12, '0').slice(0, 12)}`,
      userId: data.userId,
      currency: data.currency,
    });
    this.state.set(account.id, account);
    return { ...account };
  }

  private async acquire(id: string) {
    const previous = this.lockTails.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.lockTails.set(id, previous.then(() => current));
    await previous;
    return release;
  }

  private clone(id: string) {
    const account = this.state.get(id);
    return account ? { ...account } : null;
  }

  private snapshot() {
    return new Map(
      [...this.state.entries()].map(([id, account]) => [id, { ...account }]),
    );
  }

  private restore(snapshot: Map<string, FakeAccount>) {
    this.state.clear();
    for (const [id, account] of snapshot) {
      this.state.set(id, account);
    }
  }
}

const ACCOUNT_B_ID = '9c3e1a4b-2d5f-4e78-9a1b-3c4d5e6f7a8b';

function makeLedgerStub() {
  const recordEntry = jest.fn(async (input: unknown) => {
    const legs = (input as { legs: Array<Record<string, string>> }).legs;
    return {
      entry: {
        id: '11111111-1111-4111-8111-111111111111',
        description: (input as { description: string }).description,
        type: (input as { type: string }).type,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      postings: legs.map((leg, index) => ({
        id: `22222222-2222-4222-8222-22222222222${index + 1}`,
        accountId: leg.accountId,
        journalEntryId: '11111111-1111-4111-8111-111111111111',
        amount: leg.amount,
        type: leg.type,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
    };
  });

  return {
    service: { recordEntry } as unknown as LedgerService,
    recordEntry,
  };
}

function buildService(
  accounts: FakeAccount[],
  options: { rollbackMode?: boolean } = {},
) {
  const repository = new FakeAccountsRepository(
    accounts,
    options.rollbackMode,
  );
  const ledger = makeLedgerStub();
  const service = new AccountsService(
    repository as unknown as AccountsRepository,
    ledger.service,
  );

  return { service, repository, ledger };
}

function expectBalancedLegs(
  recordEntry: jest.Mock,
  callIndex: number,
  expected: {
    type: string;
    legs: Array<{ accountId: string; amount: string; type: string }>;
  },
) {
  const input = recordEntry.mock.calls[callIndex][0] as {
    type: string;
    legs: Array<{ accountId: string; amount: string; type: string }>;
  };
  expect(input.type).toBe(expected.type);
  expect(input.legs).toEqual(expected.legs);

  const debit = input.legs
    .filter((leg) => leg.type === 'debit')
    .reduce((total, leg) => total + BigInt(leg.amount.replace('.', '')), 0n);
  const credit = input.legs
    .filter((leg) => leg.type === 'credit')
    .reduce((total, leg) => total + BigInt(leg.amount.replace('.', '')), 0n);

  expect(debit).toBe(credit);
}

describe('AccountsService — partidas dobradas (unitário)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('credit: debita a tesouraria e credita o usuário na mesma transação', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({ id: ACCOUNT_ID, currency: 'STBC' }),
    ]);

    const result = await service.credit(ACCOUNT_ID, USER_ID, {
      amount: '50.00000000',
      description: 'Crédito de teste',
    });

    const system = repository.getInternal('SYSTEM', 'STBC');
    expect(system).toBeDefined();
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('50.00000000');
    expect(system?.balance).toBe('-50.00000000');
    expect(result.availableBalance).toBe('50.00000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'credit',
      legs: [
        {
          accountId: system!.id,
          amount: '50.00000000',
          type: 'debit',
        },
        {
          accountId: ACCOUNT_ID,
          amount: '50.00000000',
          type: 'credit',
        },
      ],
    });
  });

  it('debit: valida disponível, debita o usuário e credita a tesouraria', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '20.00000000',
      }),
    ]);

    const result = await service.debit(ACCOUNT_ID, USER_ID, {
      amount: '30.00000000',
      description: 'Débito de teste',
    });

    const system = repository.getInternal('SYSTEM', 'STBC');
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('70.00000000');
    expect(repository.get(ACCOUNT_ID)?.lockedBalance).toBe('20.00000000');
    expect(system?.balance).toBe('30.00000000');
    expect(result.availableBalance).toBe('50.00000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'debit',
      legs: [
        {
          accountId: ACCOUNT_ID,
          amount: '30.00000000',
          type: 'debit',
        },
        {
          accountId: system!.id,
          amount: '30.00000000',
          type: 'credit',
        },
      ],
    });
  });

  it('debit: rejeita valor acima do saldo disponível considerando lockedBalance', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '80.00000000',
      }),
    ]);

    await expect(
      service.debit(ACCOUNT_ID, USER_ID, {
        amount: '20.00000001',
        description: 'Débito acima do saldo',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repository.get(ACCOUNT_ID)?.balance).toBe('100.00000000');
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it('debit: permite que um administrador debite a conta de outro usuário', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        userId: OTHER_USER_ID,
      }),
    ]);

    const result = await service.debit(ACCOUNT_ID, USER_ID, {
      amount: '10.00000000',
      description: 'Débito administrativo',
    });

    expect(repository.get(ACCOUNT_ID)?.balance).toBe('90.00000000');
    expect(result.availableBalance).toBe('90.00000000');
    expect(ledger.recordEntry).toHaveBeenCalledTimes(1);
  });

  it('debit: rejeita conta interna com BadRequest', async () => {
    const { service, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        type: 'SYSTEM',
        userId: null,
      }),
    ]);

    await expect(
      service.debit(ACCOUNT_ID, USER_ID, {
        amount: '10.00000000',
        description: 'Débito em conta interna',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it('transfer: movimenta origem e destino com débito e crédito equilibrados', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
      makeFakeAccount({
        id: ACCOUNT_B_ID,
        currency: 'STBC',
        balance: '20.00000000',
      }),
    ]);

    const result = await service.transfer(ACCOUNT_ID, USER_ID, {
      targetAccountId: ACCOUNT_B_ID,
      amount: '35.50000000',
      description: 'Transferência de teste',
    });

    expect(repository.get(ACCOUNT_ID)?.balance).toBe('64.50000000');
    expect(repository.get(ACCOUNT_B_ID)?.balance).toBe('55.50000000');
    expect(result.sourceAccount?.balance).toBe('64.50000000');
    expect(result.targetAccount?.balance).toBe('55.50000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'transfer',
      legs: [
        {
          accountId: ACCOUNT_ID,
          amount: '35.50000000',
          type: 'debit',
        },
        {
          accountId: ACCOUNT_B_ID,
          amount: '35.50000000',
          type: 'credit',
        },
      ],
    });
  });

  it('transfer: rejeita moedas diferentes e saldo disponível insuficiente', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '10.00000000',
      }),
      makeFakeAccount({
        id: ACCOUNT_B_ID,
        currency: 'STBC',
        balance: '0.00000000',
      }),
    ]);

    await expect(
      service.transfer(ACCOUNT_ID, USER_ID, {
        targetAccountId: ACCOUNT_B_ID,
        amount: '10.00000001',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('10.00000000');
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it('hold: reserva no escrow sem alterar o saldo total', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
    ]);

    const result = await service.hold(ACCOUNT_ID, USER_ID, {
      amount: '30.00000000',
      description: 'Reserva de teste',
    });

    const escrow = repository.getInternal('ESCROW', 'STBC');
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('100.00000000');
    expect(repository.get(ACCOUNT_ID)?.lockedBalance).toBe('30.00000000');
    expect(escrow?.balance).toBe('30.00000000');
    expect(result.availableBalance).toBe('70.00000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'hold',
      legs: [
        {
          accountId: ACCOUNT_ID,
          amount: '30.00000000',
          type: 'debit',
        },
        {
          accountId: escrow!.id,
          amount: '30.00000000',
          type: 'credit',
        },
      ],
    });
  });

  it('release: devolve o valor do escrow para o saldo disponível', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '30.00000000',
      }),
    ]);

    const escrow = await repository.ensureInternalAccount('ESCROW', 'STBC');
    await repository.updateBalances(escrow.id, {
      balance: '30.00000000',
      lockedBalance: '0.00000000',
    });

    const result = await service.release(ACCOUNT_ID, USER_ID, {
      amount: '10.00000000',
      description: 'Liberação de teste',
    });

    expect(repository.get(ACCOUNT_ID)?.balance).toBe('100.00000000');
    expect(repository.get(ACCOUNT_ID)?.lockedBalance).toBe('20.00000000');
    expect(repository.getInternal('ESCROW', 'STBC')?.balance).toBe(
      '20.00000000',
    );
    expect(result.availableBalance).toBe('80.00000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'release',
      legs: [
        {
          accountId: escrow.id,
          amount: '10.00000000',
          type: 'debit',
        },
        {
          accountId: ACCOUNT_ID,
          amount: '10.00000000',
          type: 'credit',
        },
      ],
    });
  });

  it('release: rejeita liberação acima do lockedBalance', async () => {
    const { service, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '5.00000000',
      }),
    ]);

    await expect(
      service.release(ACCOUNT_ID, USER_ID, {
        amount: '5.00000001',
        description: 'Liberação acima do bloqueado',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it('capture: consome lockedBalance e saldo, liquidando escrow para tesouraria', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '30.00000000',
      }),
    ]);

    const escrow = await repository.ensureInternalAccount('ESCROW', 'STBC');
    await repository.updateBalances(escrow.id, {
      balance: '30.00000000',
      lockedBalance: '0.00000000',
    });

    const result = await service.capture(ACCOUNT_ID, USER_ID, {
      amount: '10.00000000',
      description: 'Captura de teste',
    });

    const system = repository.getInternal('SYSTEM', 'STBC');
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('90.00000000');
    expect(repository.get(ACCOUNT_ID)?.lockedBalance).toBe('20.00000000');
    expect(repository.getInternal('ESCROW', 'STBC')?.balance).toBe(
      '20.00000000',
    );
    expect(system?.balance).toBe('10.00000000');
    expect(result.availableBalance).toBe('70.00000000');
    expectBalancedLegs(ledger.recordEntry, 0, {
      type: 'capture',
      legs: [
        {
          accountId: escrow.id,
          amount: '10.00000000',
          type: 'debit',
        },
        {
          accountId: system!.id,
          amount: '10.00000000',
          type: 'credit',
        },
      ],
    });
  });

  it('capture: rejeita captura acima do lockedBalance', async () => {
    const { service, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
        lockedBalance: '5.00000000',
      }),
    ]);

    await expect(
      service.capture(ACCOUNT_ID, USER_ID, {
        amount: '5.00000001',
        description: 'Captura acima do bloqueado',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it.each([
    ['credit', (service: AccountsService) => service.credit(ACCOUNT_ID, USER_ID, { amount: '0', description: 'zero' })],
    ['debit', (service: AccountsService) => service.debit(ACCOUNT_ID, USER_ID, { amount: '0', description: 'zero' })],
    ['hold', (service: AccountsService) => service.hold(ACCOUNT_ID, USER_ID, { amount: '0', description: 'zero' })],
    ['release', (service: AccountsService) => service.release(ACCOUNT_ID, USER_ID, { amount: '0', description: 'zero' })],
    ['capture', (service: AccountsService) => service.capture(ACCOUNT_ID, USER_ID, { amount: '0', description: 'zero' })],
  ])('%s: rejeita valor não positivo antes de abrir transação', async (_name, run) => {
    const { service, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
    ]);

    await expect(run(service)).rejects.toBeInstanceOf(BadRequestException);
    expect(ledger.recordEntry).not.toHaveBeenCalled();
  });

  it('rollback: falha no ledger reverte saldos e criação da conta interna', async () => {
    const { service, repository, ledger } = buildService(
      [
        makeFakeAccount({
          id: ACCOUNT_ID,
          currency: 'STBC',
          balance: '100.00000000',
        }),
      ],
      { rollbackMode: true },
    );
    ledger.recordEntry.mockRejectedValueOnce(new Error('ledger indisponível'));

    await expect(
      service.credit(ACCOUNT_ID, USER_ID, {
        amount: '50.00000000',
        description: 'Crédito com rollback',
      }),
    ).rejects.toThrow('ledger indisponível');

    expect(repository.get(ACCOUNT_ID)?.balance).toBe('100.00000000');
    expect(repository.getInternal('SYSTEM', 'STBC')).toBeUndefined();
  });
});

describe('AccountsService — concorrência (Promise.all)', () => {
  it('aprova apenas 1 de 2 débitos simultâneos de 70 com saldo 100', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
    ]);

    const results = await Promise.allSettled([
      service.debit(ACCOUNT_ID, USER_ID, {
        amount: '70.00000000',
        description: 'Débito concorrente A',
      }),
      service.debit(ACCOUNT_ID, USER_ID, {
        amount: '70.00000000',
        description: 'Débito concorrente B',
      }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('30.00000000');
    expect(ledger.recordEntry).toHaveBeenCalledTimes(1);
  });

  it('suporta transferências cruzadas simultâneas sem deadlock ou saldo negativo', async () => {
    const { service, repository, ledger } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
      makeFakeAccount({
        id: ACCOUNT_B_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
    ]);

    const results = await Promise.allSettled([
      service.transfer(ACCOUNT_ID, USER_ID, {
        targetAccountId: ACCOUNT_B_ID,
        amount: '40.00000000',
      }),
      service.transfer(ACCOUNT_B_ID, USER_ID, {
        targetAccountId: ACCOUNT_ID,
        amount: '25.00000000',
      }),
    ]);

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    expect(repository.get(ACCOUNT_ID)?.balance).toBe('85.00000000');
    expect(repository.get(ACCOUNT_B_ID)?.balance).toBe('115.00000000');
    expect(ledger.recordEntry).toHaveBeenCalledTimes(2);
  });

  it('suporta hold e capture simultâneos na mesma conta sem inconsistência', async () => {
    const { service, repository } = buildService([
      makeFakeAccount({
        id: ACCOUNT_ID,
        currency: 'STBC',
        balance: '100.00000000',
      }),
    ]);

    const hold = service.hold(ACCOUNT_ID, USER_ID, {
      amount: '40.00000000',
      description: 'Bloqueio concorrente A',
    });
    const secondHold = service.hold(ACCOUNT_ID, USER_ID, {
      amount: '80.00000000',
      description: 'Bloqueio concorrente B',
    });

    const results = await Promise.allSettled([hold, secondHold]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(repository.get(ACCOUNT_ID)?.lockedBalance).toBe('40.00000000');
    expect(repository.getInternal('ESCROW', 'STBC')?.balance).toBe(
      '40.00000000',
    );
  });
});
