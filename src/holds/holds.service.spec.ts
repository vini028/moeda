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
import { Hold } from '../db/schema/holds.schema';
import { LedgerService } from '../ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { HoldsService } from './holds.service';
import { HoldsRepository } from './repository/holds.repository';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const ACCOUNT_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const ESCROW_ID = '22222222-2222-4222-8222-222222222222';
const SYSTEM_ID = '11111111-1111-4111-8111-111111111111';
const HOLD_ID = '33333333-3333-4333-8333-333333333333';
const ACTOR_ID = '44444444-4444-4444-8444-444444444444';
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

function makeHold(overrides: Partial<Hold> = {}): Hold {
  return {
    id: HOLD_ID,
    accountId: ACCOUNT_ID,
    amount: '1.00000000',
    releasedAmount: '0.00000000',
    capturedAmount: '0.00000000',
    status: 'ACTIVE',
    reference: null,
    description: 'Hold de teste',
    createdBy: ACTOR_ID,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

interface HoldSeed {
  account?: Partial<Account>;
  escrowBalance?: string;
  systemBalance?: string;
  hold?: Partial<Hold>;
}

function buildService(seed: HoldSeed = {}) {
  const accounts = new Map<string, Account>();
  const account = makeAccount({
    id: ACCOUNT_ID,
    type: 'USER',
    currency: 'STBC',
    balance: '1.00000000',
    ...seed.account,
  });
  accounts.set(ACCOUNT_ID, account);
  accounts.set(
    ESCROW_ID,
    makeAccount({
      id: ESCROW_ID,
      type: 'ESCROW',
      currency: 'STBC',
      balance: seed.escrowBalance ?? '0.00000000',
    }),
  );
  if (seed.systemBalance !== undefined) {
    accounts.set(
      SYSTEM_ID,
      makeAccount({
        id: SYSTEM_ID,
        type: 'SYSTEM',
        currency: 'STBC',
        balance: seed.systemBalance,
      }),
    );
  }

  const holds = new Map<string, Hold>();
  if (seed.hold) {
    const hold = makeHold({
      accountId: account.id,
      ...seed.hold,
    });
    holds.set(hold.id, hold);
  }

  const createHold = jest.fn(async (input: Record<string, unknown>) => {
    const hold = makeHold({
      accountId: String(input.accountId),
      amount: String(input.amount),
      reference: (input.reference as string | null) ?? null,
      description: String(input.description),
      createdBy: String(input.createdBy),
    });
    holds.set(hold.id, hold);
    return hold;
  });
  const findByIdForUpdate = jest.fn(
    async (id: string) => holds.get(id) ?? null,
  );
  const updateHold = jest.fn(
    async (id: string, input: Partial<Hold>): Promise<Hold> => {
      const hold = holds.get(id);
      if (!hold) {
        throw new Error('hold não encontrado no fake');
      }
      Object.assign(hold, input);
      return hold;
    },
  );
  const holdsRepository = {
    create: createHold,
    findById: jest.fn(async (id: string) => holds.get(id) ?? null),
    findByIdForUpdate,
    update: updateHold,
    findByAccountId: jest.fn(async (accountId: string) =>
      [...holds.values()].filter((hold) => hold.accountId === accountId),
    ),
  } as unknown as HoldsRepository;

  const accountsRepository = {
    findById: jest.fn(async (id: string) => accounts.get(id) ?? null),
    ensureInternalAccount: jest.fn(async (type: string, currency: string) => {
      const id = type === 'ESCROW' ? ESCROW_ID : SYSTEM_ID;
      if (!accounts.has(id)) {
        accounts.set(
          id,
          makeAccount({ id, type: type as Account['type'], currency }),
        );
      }
      return accounts.get(id) ?? null;
    }),
    lockAccounts: jest.fn(async (ids: string[]) =>
      [...new Set(ids)]
        .map((id) => accounts.get(id))
        .filter((candidate): candidate is Account => Boolean(candidate))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ),
    updateBalances: jest.fn(
      async (id: string, next: { balance: string; lockedBalance: string }) => {
        const target = accounts.get(id);
        if (!target) {
          return null;
        }
        target.balance = next.balance;
        target.lockedBalance = next.lockedBalance;
        return target;
      },
    ),
  } as unknown as AccountsRepository;

  const recordEntry = jest.fn(async () => ({
    entry: { id: '55555555-5555-4555-8555-555555555555' },
    postings: [],
  }));
  const ledgerService = { recordEntry } as unknown as LedgerService;

  const idempotencyService = {
    run: jest.fn(async (_input, work) => {
      const result = await work(TX);
      return { replayed: false, status: result.status, body: result.body };
    }),
  } as unknown as IdempotencyService;
  const outbox = { record: jest.fn() } as unknown as OutboxService;

  const service = new HoldsService(
    holdsRepository,
    accountsRepository,
    ledgerService,
    idempotencyService,
    outbox,
  );

  return {
    service,
    accounts,
    holds,
    recordEntry,
    findByIdForUpdate,
  };
}

describe('HoldsService', () => {
  it('cria hold: eleva locked e ESCROW e registra lançamento hold', async () => {
    const { service, accounts, holds, recordEntry } = buildService();

    const result = await service.create(ACCOUNT_ID, ACTOR_ID, 'key-hold-1', {
      amount: '0.00000001',
      description: 'Hold de teste',
      reference: 'ref-hold',
    });

    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.00000001');
    expect(accounts.get(ESCROW_ID)?.balance).toBe('0.00000001');
    expect(holds.get(HOLD_ID)?.amount).toBe('0.00000001');
    expect(result.body.holdId).toBe(HOLD_ID);
    expect(result.body.availableBalance).toBe('0.99999999');
    expect(recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'hold',
        holdId: HOLD_ID,
        idempotencyKey: 'key-hold-1',
        reference: 'ref-hold',
        legs: [
          { accountId: ACCOUNT_ID, amount: '0.00000001', type: 'debit' },
          { accountId: ESCROW_ID, amount: '0.00000001', type: 'credit' },
        ],
      }),
      TX,
    );
    expect(JSON.stringify(result.body)).not.toContain('bigint');
  });

  it('criação sem saldo disponível suficiente retorna 400', async () => {
    const { service } = buildService({
      account: { balance: '0.00000001' },
    });

    await expect(
      service.create(ACCOUNT_ID, ACTOR_ID, 'key-hold-2', {
        amount: '0.00000002',
        description: 'Sem saldo',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('criação em conta inativa retorna 400', async () => {
    const { service } = buildService({
      account: { status: 'INACTIVE' },
    });

    await expect(
      service.create(ACCOUNT_ID, ACTOR_ID, 'key-hold-3', {
        amount: '0.00000001',
        description: 'Conta inativa',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('release parcial reduz locked e ESCROW e mantém hold ativo', async () => {
    const { service, accounts, holds, recordEntry } = buildService({
      account: { balance: '1.00000000', lockedBalance: '1.00000000' },
      escrowBalance: '1.00000000',
      hold: { amount: '1.00000000' },
    });

    const result = await service.release(HOLD_ID, ACTOR_ID, 'key-release-1', {
      amount: '0.40000000',
      description: 'Liberação parcial',
    });

    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.60000000');
    expect(accounts.get(ESCROW_ID)?.balance).toBe('0.60000000');
    expect(holds.get(HOLD_ID)).toMatchObject({
      releasedAmount: '0.40000000',
      capturedAmount: '0.00000000',
      status: 'ACTIVE',
    });
    expect(result.body.availableBalance).toBe('0.40000000');
    expect(recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'release',
        holdId: HOLD_ID,
        legs: [
          { accountId: ESCROW_ID, amount: '0.40000000', type: 'debit' },
          { accountId: ACCOUNT_ID, amount: '0.40000000', type: 'credit' },
        ],
      }),
      TX,
    );
  });

  it('capture parcial debita a conta, credita SYSTEM e reduz locked', async () => {
    const { service, accounts, holds, recordEntry } = buildService({
      account: { balance: '1.00000000', lockedBalance: '1.00000000' },
      escrowBalance: '1.00000000',
      systemBalance: '-1.00000000',
      hold: { amount: '1.00000000' },
    });

    const result = await service.capture(HOLD_ID, ACTOR_ID, 'key-capture-1', {
      amount: '0.40000000',
      description: 'Captura parcial',
    });

    expect(accounts.get(ACCOUNT_ID)?.balance).toBe('0.60000000');
    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.60000000');
    expect(accounts.get(ESCROW_ID)?.balance).toBe('0.60000000');
    expect(accounts.get(SYSTEM_ID)?.balance).toBe('-0.60000000');
    expect(holds.get(HOLD_ID)).toMatchObject({
      capturedAmount: '0.40000000',
      status: 'ACTIVE',
    });
    expect(result.body.availableBalance).toBe('0.00000000');
    expect(recordEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'capture',
        holdId: HOLD_ID,
        legs: [
          { accountId: ESCROW_ID, amount: '0.40000000', type: 'debit' },
          { accountId: SYSTEM_ID, amount: '0.40000000', type: 'credit' },
        ],
      }),
      TX,
    );
  });

  it('fecha o hold automaticamente quando o restante é liberado', async () => {
    const { service, holds } = buildService({
      account: { balance: '1.00000000', lockedBalance: '0.40000000' },
      escrowBalance: '0.40000000',
      hold: { amount: '1.00000000', releasedAmount: '0.60000000' },
    });

    await service.release(HOLD_ID, ACTOR_ID, 'key-release-2', {
      amount: '0.40000000',
      description: 'Fechamento',
    });

    expect(holds.get(HOLD_ID)?.status).toBe('CLOSED');
    expect(holds.get(HOLD_ID)?.releasedAmount).toBe('1.00000000');
  });

  it('valor acima do restante do hold retorna 400', async () => {
    const { service } = buildService({
      account: { lockedBalance: '0.50000000' },
      escrowBalance: '0.50000000',
      hold: { amount: '1.00000000', releasedAmount: '0.50000000' },
    });

    await expect(
      service.release(HOLD_ID, ACTOR_ID, 'key-release-3', {
        amount: '0.50000001',
        description: 'Excesso',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hold já encerrado retorna 400', async () => {
    const { service } = buildService({
      account: { lockedBalance: '0.00000000' },
      escrowBalance: '0.00000000',
      hold: {
        amount: '1.00000000',
        releasedAmount: '1.00000000',
        status: 'CLOSED',
      },
    });

    await expect(
      service.release(HOLD_ID, ACTOR_ID, 'key-release-4', {
        amount: '0.00000001',
        description: 'Hold encerrado',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('hold inexistente retorna 404', async () => {
    const { service } = buildService();

    await expect(
      service.release(HOLD_ID, ACTOR_ID, 'key-release-5', {
        amount: '0.00000001',
        description: 'Inexistente',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('conta INACTIVE ainda permite release e capture do hold', async () => {
    const { service, accounts, holds } = buildService({
      account: {
        status: 'INACTIVE',
        balance: '1.00000000',
        lockedBalance: '1.00000000',
      },
      escrowBalance: '1.00000000',
      systemBalance: '-1.00000000',
      hold: { amount: '1.00000000' },
    });

    await service.release(HOLD_ID, ACTOR_ID, 'key-release-6', {
      amount: '0.40000000',
      description: 'Liberação em conta inativa',
    });
    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.60000000');

    await service.capture(HOLD_ID, ACTOR_ID, 'key-capture-2', {
      amount: '0.60000000',
      description: 'Captura em conta inativa',
    });

    expect(holds.get(HOLD_ID)).toMatchObject({
      releasedAmount: '0.40000000',
      capturedAmount: '0.60000000',
      status: 'CLOSED',
    });
    expect(accounts.get(ACCOUNT_ID)?.balance).toBe('0.40000000');
    expect(accounts.get(ACCOUNT_ID)?.lockedBalance).toBe('0.00000000');
  });

  describe('mapeamento de erros PostgreSQL', () => {
    it.each([
      ['23514', ConflictException],
      ['22003', BadRequestException],
      ['40P01', ServiceUnavailableException],
    ])('código %s vira %s', async (code, exception) => {
      const { service, findByIdForUpdate } = buildService();
      findByIdForUpdate.mockRejectedValueOnce(
        Object.assign(new Error('database failure'), { code }),
      );

      await expect(
        service.release(HOLD_ID, ACTOR_ID, `key-${code}`, {
          amount: '0.00000001',
          description: 'Falha de banco',
        }),
      ).rejects.toBeInstanceOf(exception);
    });
  });
});
