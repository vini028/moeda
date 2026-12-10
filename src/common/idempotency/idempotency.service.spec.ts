import { UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DbExecutor } from '../../db/db-executor';
import { canonicalJson } from './canonical-json.util';
import {
  IdempotencyKeyRow,
  IdempotencyRepository,
  InsertIdempotencyKeyInput,
} from './idempotency.repository';
import { IdempotencyService } from './idempotency.service';

const ACTOR_ID = '550e8400-e29b-41d4-a716-446655440000';
const TX = {} as DbExecutor;

function hashOf(payload: unknown): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

function makeRow(
  overrides: Partial<IdempotencyKeyRow> = {},
): IdempotencyKeyRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    scope: `${ACTOR_ID}:issuance:mint`,
    key: 'key-1',
    requestHash: hashOf({ amount: '0.00000001' }),
    responseStatus: 200,
    responseBody: { ok: true },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    expiresAt: new Date('2026-01-02T00:00:00.000Z'),
    ...overrides,
  };
}

function buildService() {
  const transaction = jest.fn(
    async <T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> =>
      callback(TX),
  );
  const deleteExpired = jest.fn(async () => undefined);
  const insertIfAbsent = jest.fn(
    async (
      input: InsertIdempotencyKeyInput,
    ): Promise<IdempotencyKeyRow | null> => ({ ...makeRow(), ...input }),
  );
  const findForUpdate = jest.fn(
    async (): Promise<IdempotencyKeyRow | null> => null,
  );
  const complete = jest.fn(async () => undefined);

  const repository = {
    transaction,
    deleteExpired,
    insertIfAbsent,
    findForUpdate,
    complete,
  };

  const service = new IdempotencyService(
    repository as unknown as IdempotencyRepository,
  );

  return {
    service,
    repository,
    transaction,
    deleteExpired,
    insertIfAbsent,
    findForUpdate,
    complete,
  };
}

describe('IdempotencyService', () => {
  it('na primeira execução insere a chave, roda work e grava a resposta', async () => {
    const { service, insertIfAbsent, complete } = buildService();
    const work = jest.fn(async () => ({
      status: 201,
      body: { value: '0.00000001' },
    }));

    const result = await service.run(
      {
        actorId: ACTOR_ID,
        operation: 'issuance:mint',
        key: 'key-1',
        payload: { amount: '0.00000001' },
      },
      work,
    );

    expect(work).toHaveBeenCalledTimes(1);
    expect(work).toHaveBeenCalledWith(TX);
    expect(insertIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: `${ACTOR_ID}:issuance:mint`,
        key: 'key-1',
        requestHash: hashOf({ amount: '0.00000001' }),
      }),
      TX,
    );
    expect(complete).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      201,
      { value: '0.00000001' },
      TX,
    );
    expect(result).toEqual({
      replayed: false,
      status: 201,
      body: { value: '0.00000001' },
    });
  });

  it('replay devolve status e corpo gravados sem rodar work', async () => {
    const { service, findForUpdate, insertIfAbsent, complete } = buildService();
    insertIfAbsent.mockResolvedValueOnce(null);
    findForUpdate.mockResolvedValueOnce(
      makeRow({ responseStatus: 201, responseBody: { replayed: 'yes' } }),
    );
    const work = jest.fn();

    const result = await service.run(
      {
        actorId: ACTOR_ID,
        operation: 'issuance:mint',
        key: 'key-1',
        payload: { amount: '0.00000001' },
      },
      work,
    );

    expect(work).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(result).toEqual({
      replayed: true,
      status: 201,
      body: { replayed: 'yes' },
    });
  });

  it('payload diferente para a mesma chave retorna 422', async () => {
    const { service, findForUpdate, insertIfAbsent } = buildService();
    insertIfAbsent.mockResolvedValueOnce(null);
    findForUpdate.mockResolvedValueOnce(
      makeRow({ requestHash: hashOf({ amount: '0.00000002' }) }),
    );

    await expect(
      service.run(
        {
          actorId: ACTOR_ID,
          operation: 'issuance:mint',
          key: 'key-1',
          payload: { amount: '0.00000001' },
        },
        jest.fn(),
      ),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('propaga falha de work sem chamar complete', async () => {
    const { service, complete } = buildService();
    const failure = new Error('falha de negócio');

    await expect(
      service.run(
        {
          actorId: ACTOR_ID,
          operation: 'issuance:mint',
          key: 'key-1',
          payload: { amount: '0.00000001' },
        },
        async () => {
          throw failure;
        },
      ),
    ).rejects.toBe(failure);

    expect(complete).not.toHaveBeenCalled();
  });

  it('chama deleteExpired antes de insertIfAbsent', async () => {
    const { service, deleteExpired, insertIfAbsent } = buildService();

    await service.run(
      {
        actorId: ACTOR_ID,
        operation: 'issuance:mint',
        key: 'key-expired',
        payload: { amount: '0.00000001' },
      },
      async () => ({ status: 200, body: {} }),
    );

    expect(deleteExpired).toHaveBeenCalledWith(
      `${ACTOR_ID}:issuance:mint`,
      'key-expired',
      expect.any(Date),
      TX,
    );
    expect(deleteExpired.mock.invocationCallOrder[0]).toBeLessThan(
      insertIfAbsent.mock.invocationCallOrder[0],
    );
  });

  it('faz round-trip JSON do corpo: Date vira string ISO', async () => {
    const { service, complete } = buildService();
    const when = new Date('2026-01-01T00:00:00.000Z');

    const result = await service.run(
      {
        actorId: ACTOR_ID,
        operation: 'issuance:mint',
        key: 'key-1',
        payload: { amount: '0.00000001' },
      },
      async () => ({ status: 200, body: { when } }),
    );

    expect(complete).toHaveBeenCalledWith(
      expect.any(String),
      200,
      { when: '2026-01-01T00:00:00.000Z' },
      TX,
    );
    expect(result.body).toEqual({ when: '2026-01-01T00:00:00.000Z' });
    expect(JSON.stringify(result.body)).not.toContain('[object');
  });

  it('inclui actorId no escopo da chave', async () => {
    const { service, insertIfAbsent } = buildService();

    await service.run(
      {
        actorId: ACTOR_ID,
        operation: 'reserves:deposit:STBC',
        key: 'key-1',
        payload: { amount: '0.00000001' },
      },
      async () => ({ status: 200, body: {} }),
    );

    expect(insertIfAbsent.mock.calls[0][0].scope).toBe(
      `${ACTOR_ID}:reserves:deposit:STBC`,
    );
  });
});
