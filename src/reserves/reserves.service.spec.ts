import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Account,
  AccountsRepository,
} from '../accounts/repository/accounts.repository';
import { DbExecutor } from '../db/db-executor';
import { IdempotencyService } from '../common/idempotency/idempotency.service';
import { ReservesService } from './reserves.service';
import { ReservesRepository } from './repository/reserves.repository';

const ACTOR_ID = '550e8400-e29b-41d4-a716-446655440000';
const SYSTEM_ID = '11111111-1111-4111-8111-111111111111';
const TX = {} as DbExecutor;

function makeAccount(
  overrides: Partial<Account> & Pick<Account, 'id' | 'type' | 'currency'>,
): Account {
  return {
    userId: overrides.type === 'USER' ? ACTOR_ID : null,
    balance: '0.00000000',
    lockedBalance: '0.00000000',
    status: 'ACTIVE',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService(options: {
  reserveBalance?: string;
  systemBalance?: string;
  lockReserveError?: { code: string } | null;
}) {
  let reserveBalance = options.reserveBalance ?? '0.00000000';
  const system = makeAccount({
    id: SYSTEM_ID,
    type: 'SYSTEM',
    currency: 'STBC',
    balance: options.systemBalance ?? '0.00000000',
  });

  const lockReserve = jest.fn(async () => {
    if (options.lockReserveError) {
      throw Object.assign(
        new Error('database failure'),
        options.lockReserveError,
      );
    }
    return {
      currency: 'STBC',
      balance: reserveBalance,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
  });
  const findReserve = jest.fn(async () => ({
    currency: 'STBC',
    balance: reserveBalance,
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }));
  const updateBalance = jest.fn(async (_currency: string, balance: string) => {
    reserveBalance = balance;
    return {
      currency: 'STBC',
      balance,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
  });
  const insertEntry = jest.fn(async (input: Record<string, unknown>) => ({
    id: '22222222-2222-4222-8222-222222222222',
    currency: input.currency,
    type: input.type,
    amount: input.amount,
    reference: input.reference ?? null,
    description: input.description,
    createdBy: input.createdBy,
    idempotencyKey: input.idempotencyKey ?? null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
  }));

  const reservesRepository = {
    lockReserve,
    findReserve,
    updateBalance,
    insertEntry,
  } as unknown as ReservesRepository;
  const accountsRepository = {
    findInternalAccount: jest.fn(async () => system),
  } as unknown as AccountsRepository;
  const idempotencyService = {
    run: jest.fn(async (_input, work) => {
      const result = await work(TX);
      return { replayed: false, status: result.status, body: result.body };
    }),
  } as unknown as IdempotencyService;

  const service = new ReservesService(
    reservesRepository,
    accountsRepository,
    idempotencyService,
  );

  return {
    service,
    lockReserve,
    updateBalance,
    insertEntry,
    getReserveBalance: () => reserveBalance,
  };
}

describe('ReservesService', () => {
  it('depósito soma ao saldo da reserva e registra a entrada', async () => {
    const { service, insertEntry, getReserveBalance } = buildService({
      reserveBalance: '1.00000001',
    });

    const result = await service.deposit('STBC', ACTOR_ID, 'key-deposit-1', {
      amount: '0.00000001',
      description: 'Depósito de teste',
      reference: 'ref-1',
    });

    expect(getReserveBalance()).toBe('1.00000002');
    expect(result.replayed).toBe(false);
    expect(result.body.reserveBalance).toBe('1.00000002');
    expect(result.body.entry).toMatchObject({
      type: 'deposit',
      amount: '0.00000001',
      reference: 'ref-1',
      createdBy: ACTOR_ID,
    });
    expect(insertEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'deposit',
        idempotencyKey: 'key-deposit-1',
      }),
      TX,
    );
    expect(JSON.stringify(result.body)).not.toContain('bigint');
  });

  it('retirada até reserva − emissão líquida é aceita', async () => {
    const { service, getReserveBalance } = buildService({
      reserveBalance: '1.00000001',
      systemBalance: '-0.00000001',
    });

    const result = await service.withdraw('STBC', ACTOR_ID, 'key-withdraw-1', {
      amount: '1.00000000',
      description: 'Retirada de teste',
    });

    expect(getReserveBalance()).toBe('0.00000001');
    expect(result.body.reserveBalance).toBe('0.00000001');
    expect(result.body.entry.type).toBe('withdrawal');
  });

  it('retirada acima do lastro disponível retorna 409', async () => {
    const { service } = buildService({
      reserveBalance: '0.00000001',
      systemBalance: '0.00000000',
    });

    await expect(
      service.withdraw('STBC', ACTOR_ID, 'key-withdraw-2', {
        amount: '0.00000002',
        description: 'Retirada acima do lastro',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('valor zero ou negativo retorna 400', async () => {
    const { service } = buildService({ reserveBalance: '1.00000000' });

    for (const amount of ['0.00000000', '-1.00000000']) {
      await expect(
        service.deposit('STBC', ACTOR_ID, `key-${amount}`, {
          amount,
          description: 'Valor inválido',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('getSummary é coerente com reserva e emissão líquida', async () => {
    const { service } = buildService({
      reserveBalance: '10.00000001',
      systemBalance: '-4.00000002',
    });

    await expect(service.getSummary('STBC')).resolves.toEqual({
      currency: 'STBC',
      reserveBalance: '10.00000001',
      netIssuance: '4.00000002',
      availableBacking: '5.99999999',
    });
  });

  describe('mapeamento de erros PostgreSQL', () => {
    it.each([
      ['23514', ConflictException],
      ['22003', BadRequestException],
      ['40P01', ServiceUnavailableException],
    ])('código %s vira %s', async (code, exception) => {
      const { service } = buildService({
        reserveBalance: '1.00000000',
        lockReserveError: { code },
      });

      await expect(
        service.deposit('STBC', ACTOR_ID, `key-${code}`, {
          amount: '0.00000001',
          description: 'Falha de banco',
        }),
      ).rejects.toBeInstanceOf(exception);
    });
  });
});
