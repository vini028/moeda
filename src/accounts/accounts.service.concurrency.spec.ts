import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AccountsService } from './accounts.service';
import { AccountsRepository, DbExecutor } from './repository/accounts.repository';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const ACCOUNT_A_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const ACCOUNT_B_ID = '9c3e1a4b-2d5f-4e78-9a1b-3c4d5e6f7a8b';

const makeAccount = (
  overrides: Partial<{
    id: string;
    userId: string;
    currency: string;
    balance: string;
    status: string;
  }> = {},
) => ({
  id: ACCOUNT_A_ID,
  userId: USER_ID,
  currency: 'STBC',
  balance: '100.00000000',
  status: 'ACTIVE',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

describe('AccountsService — debit e transfer (unitário)', () => {
  let service: AccountsService;
  let repository: jest.Mocked<AccountsRepository>;

  beforeEach(async () => {
    const fakeTx = {} as DbExecutor;

    repository = {
      create: jest.fn(),
      findById: jest.fn(),
      findByUserId: jest.fn(),
      findByIdForUpdate: jest.fn(),
      updateBalance: jest.fn(),
      transaction: jest.fn(
        <T>(cb: (tx: DbExecutor) => Promise<T>): Promise<T> => cb(fakeTx),
      ),
    } as unknown as jest.Mocked<AccountsRepository>;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: AccountsRepository, useValue: repository },
      ],
    }).compile();

    service = module.get<AccountsService>(AccountsService);
  });

  describe('debit', () => {
    it('deve debitar valor válido e manter precisão decimal de 8 casas', async () => {
      repository.findByIdForUpdate.mockResolvedValueOnce(
        makeAccount({ balance: '100.00000000' }),
      );
      repository.updateBalance.mockImplementationOnce(async (id, nextBalance) =>
        makeAccount({ id, balance: nextBalance }),
      );

      const res = await service.debit(ACCOUNT_A_ID, USER_ID, {
        amount: '29.75000000',
        description: 'Saque de teste',
      });

      expect(repository.findByIdForUpdate).toHaveBeenCalledWith(
        ACCOUNT_A_ID,
        expect.anything(),
      );
      expect(repository.updateBalance).toHaveBeenCalledWith(
        ACCOUNT_A_ID,
        '70.25000000',
        expect.anything(),
      );
      expect(res.account?.balance).toBe('70.25000000');
      expect(res.description).toBe('Saque de teste');
    });

    it('deve bloquear débito que deixaria o saldo negativo', async () => {
      repository.findByIdForUpdate.mockResolvedValueOnce(
        makeAccount({ balance: '50.00000000' }),
      );

      await expect(
        service.debit(ACCOUNT_A_ID, USER_ID, { amount: '50.00000001' }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(repository.updateBalance).not.toHaveBeenCalled();
    });

    it('deve bloquear débito de conta de outro usuário', async () => {
      repository.findByIdForUpdate.mockResolvedValueOnce(
        makeAccount({ userId: OTHER_USER_ID }),
      );

      await expect(
        service.debit(ACCOUNT_A_ID, USER_ID, { amount: '10.00000000' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('transfer', () => {
    it('deve transferir entre origem e destino dentro da transação', async () => {
      const accA = makeAccount({ id: ACCOUNT_A_ID, balance: '100.00000000' });
      const accB = makeAccount({ id: ACCOUNT_B_ID, balance: '20.00000000' });

      repository.findByIdForUpdate.mockImplementation(async (id) =>
        id === ACCOUNT_A_ID ? { ...accA } : { ...accB },
      );
      repository.updateBalance.mockImplementation(async (id, nextBalance) =>
        makeAccount({ id, balance: nextBalance }),
      );

      const res = await service.transfer(ACCOUNT_A_ID, USER_ID, {
        targetAccountId: ACCOUNT_B_ID,
        amount: '35.50000000',
        description: 'Transferência interna',
      });

      expect(res.sourceAccount?.balance).toBe('64.50000000');
      expect(res.targetAccount?.balance).toBe('55.50000000');
      expect(res.description).toBe('Transferência interna');
    });

    it('deve bloquear transferência quando saldo da origem for insuficiente', async () => {
      const accA = makeAccount({ id: ACCOUNT_A_ID, balance: '25.00000000' });
      const accB = makeAccount({ id: ACCOUNT_B_ID, balance: '10.00000000' });

      repository.findByIdForUpdate.mockImplementation(async (id) =>
        id === ACCOUNT_A_ID ? { ...accA } : { ...accB },
      );

      await expect(
        service.transfer(ACCOUNT_A_ID, USER_ID, {
          targetAccountId: ACCOUNT_B_ID,
          amount: '25.00000001',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(repository.updateBalance).not.toHaveBeenCalled();
    });
  });
});

describe('Concorrência com Promise.all (lock serializado por conta)', () => {
  function createLockedInMemoryService(
    initialAccounts: Record<
      string,
      {
        id: string;
        userId: string;
        currency: string;
        balance: string;
        status: string;
      }
    >,
  ) {
    const state = new Map(
      Object.entries(initialAccounts).map(([k, v]) => [k, { ...v }]),
    );
    const lockTails = new Map<string, Promise<void>>();

    const acquireAccountLock = async (accountId: string) => {
      const prev = lockTails.get(accountId) ?? Promise.resolve();
      let release!: () => void;
      const current = new Promise<void>((resolve) => {
        release = resolve;
      });
      const nextTail = prev.then(() => current);
      lockTails.set(accountId, nextTail);
      await prev;
      return release;
    };

    const fakeRepo = {
      transaction: async <T>(
        cb: (tx: DbExecutor) => Promise<T>,
      ): Promise<T> => {
        const releases: Array<() => void> = [];
        const txWithLock = {
          __registerRelease: (r: () => void) => releases.push(r),
        } as unknown as DbExecutor;

        try {
          return await cb(txWithLock);
        } finally {
          while (releases.length > 0) {
            releases.pop()?.();
          }
        }
      },
      findByIdForUpdate: async (id: string, executor: DbExecutor) => {
        const release = await acquireAccountLock(id);
        (
          executor as unknown as { __registerRelease: (r: () => void) => void }
        ).__registerRelease(release);
        const found = state.get(id);
        return found
          ? { ...found, createdAt: new Date(), updatedAt: new Date() }
          : null;
      },
      updateBalance: async (id: string, nextBalance: string) => {
        const current = state.get(id);
        if (!current) return null;
        current.balance = nextBalance;
        state.set(id, current);
        return { ...current, createdAt: new Date(), updatedAt: new Date() };
      },
    } as unknown as AccountsRepository;

    return {
      service: new AccountsService(fakeRepo),
      getBalance: (id: string) => state.get(id)?.balance,
    };
  }

  it('deve aprovar apenas 1 de 2 débitos simultâneos de 70.00000000 com saldo 100.00000000', async () => {
    const { service, getBalance } = createLockedInMemoryService({
      [ACCOUNT_A_ID]: {
        id: ACCOUNT_A_ID,
        userId: USER_ID,
        currency: 'STBC',
        balance: '100.00000000',
        status: 'ACTIVE',
      },
    });

    const results = await Promise.allSettled([
      service.debit(ACCOUNT_A_ID, USER_ID, { amount: '70.00000000' }),
      service.debit(ACCOUNT_A_ID, USER_ID, { amount: '70.00000000' }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(getBalance(ACCOUNT_A_ID)).toBe('30.00000000');
  });

  it('deve suportar transferências cruzadas simultâneas (A -> B e B -> A) sem deadlock nem saldo negativo', async () => {
    const { service, getBalance } = createLockedInMemoryService({
      [ACCOUNT_A_ID]: {
        id: ACCOUNT_A_ID,
        userId: USER_ID,
        currency: 'STBC',
        balance: '100.00000000',
        status: 'ACTIVE',
      },
      [ACCOUNT_B_ID]: {
        id: ACCOUNT_B_ID,
        userId: USER_ID,
        currency: 'STBC',
        balance: '100.00000000',
        status: 'ACTIVE',
      },
    });

    const results = await Promise.allSettled([
      service.transfer(ACCOUNT_A_ID, USER_ID, {
        targetAccountId: ACCOUNT_B_ID,
        amount: '40.00000000',
      }),
      service.transfer(ACCOUNT_B_ID, USER_ID, {
        targetAccountId: ACCOUNT_A_ID,
        amount: '25.00000000',
      }),
    ]);

    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(getBalance(ACCOUNT_A_ID)).toBe('85.00000000');
    expect(getBalance(ACCOUNT_B_ID)).toBe('115.00000000');
  });
});