import { MintSettlementHandler } from './mint-settlement.handler';
import type { Settlement } from '../../db/schema/settlements.schema';

function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    kind: 'MINT',
    journalEntryId: '22222222-2222-2222-2222-222222222222',
    accountId: '33333333-3333-3333-3333-333333333333',
    currency: 'STBC',
    amount: '0.00000001',
    status: 'PENDING',
    attempts: 0,
    externalReference: null,
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
    ...overrides,
  };
}

function setup(settlement: Settlement) {
  const repository = {
    findById: jest.fn().mockResolvedValue(settlement),
    findByIdForUpdate: jest.fn().mockResolvedValue(settlement),
    transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb({})),
    update: jest.fn(async (id: string, input: unknown) => ({
      ...settlement,
      ...(input as object),
    })),
  };
  const gateway = { confirmMint: jest.fn() };
  const outbox = { record: jest.fn().mockResolvedValue(null) };
  const handler = new MintSettlementHandler(
    repository as never,
    gateway as never,
    outbox as never,
  );
  return { repository, gateway, outbox, handler };
}

const context = (attemptsMade: number, attempts = 5) => ({
  attemptsMade,
  attempts,
});

describe('MintSettlementHandler', () => {
  it('sucesso marca o settlement como COMPLETED', async () => {
    const settlement = makeSettlement();
    const { repository, gateway, handler } = setup(settlement);
    gateway.confirmMint.mockResolvedValue({ externalReference: 'ext-1' });

    await handler.handle({ settlementId: settlement.id }, context(0));

    expect(gateway.confirmMint).toHaveBeenCalledWith({
      settlementId: settlement.id,
      accountId: settlement.accountId,
      currency: settlement.currency,
      amount: '0.00000001',
    });
    expect(repository.update).toHaveBeenCalledWith(
      settlement.id,
      expect.objectContaining({
        status: 'COMPLETED',
        externalReference: 'ext-1',
        attempts: 1,
      }),
      expect.anything(),
    );
  });

  it('settlement já COMPLETED é no-op', async () => {
    const settlement = makeSettlement({ status: 'COMPLETED' });
    const { gateway, repository, handler } = setup(settlement);

    await handler.handle({ settlementId: settlement.id }, context(0));

    expect(gateway.confirmMint).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('falha com tentativas restantes mantém PENDING e relança', async () => {
    const settlement = makeSettlement();
    const { gateway, repository, handler } = setup(settlement);
    gateway.confirmMint.mockRejectedValue(new Error('gateway indisponível'));

    await expect(
      handler.handle({ settlementId: settlement.id }, context(0)),
    ).rejects.toThrow('gateway indisponível');

    expect(repository.update).toHaveBeenCalledWith(
      settlement.id,
      expect.objectContaining({
        status: 'PENDING',
        attempts: 1,
        lastError: 'gateway indisponível',
      }),
      expect.anything(),
    );
  });

  it('última tentativa marca FAILED e registra settlement.failed', async () => {
    const settlement = makeSettlement();
    const { gateway, repository, outbox, handler } = setup(settlement);
    gateway.confirmMint.mockRejectedValue(new Error('falhou'));

    await expect(
      handler.handle({ settlementId: settlement.id }, context(4, 5)),
    ).rejects.toThrow('falhou');

    expect(repository.update).toHaveBeenCalledWith(
      settlement.id,
      expect.objectContaining({ status: 'FAILED', attempts: 5 }),
      expect.anything(),
    );
    expect(outbox.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'settlement.failed',
        aggregateType: 'settlement',
        aggregateId: settlement.id,
        dedupeKey: settlement.id,
      }),
      expect.anything(),
    );
  });

  it('settlement inexistente gera erro', async () => {
    const isolated = new MintSettlementHandler(
      { findById: jest.fn().mockResolvedValue(null) } as never,
      { confirmMint: jest.fn() } as never,
      { record: jest.fn() } as never,
    );
    await expect(
      isolated.handle({ settlementId: 'missing' }, context(0)),
    ).rejects.toThrow(/não encontrado/);
  });
});
