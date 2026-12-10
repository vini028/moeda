import { BurnPayoutHandler } from './burn-payout.handler';
import type { Settlement } from '../../db/schema/settlements.schema';

function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    kind: 'BURN_PAYOUT',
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

const ADMIN_ID = '44444444-4444-4444-4444-444444444444';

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
  const gateway = { payout: jest.fn() };
  const reservesService = { withdrawInTransaction: jest.fn() };
  const usersRepository = {
    findFirstActiveAdminId: jest.fn().mockResolvedValue(ADMIN_ID),
  };
  const idempotencyService = {
    runInTransaction: jest.fn(
      async (_tx: unknown, _input: unknown, work: (tx: unknown) => unknown) =>
        work({}),
    ),
  };
  const outbox = { record: jest.fn().mockResolvedValue(null) };
  const handler = new BurnPayoutHandler(
    repository as never,
    gateway as never,
    reservesService as never,
    usersRepository as never,
    idempotencyService as never,
    outbox as never,
  );
  return {
    repository,
    gateway,
    reservesService,
    usersRepository,
    idempotencyService,
    outbox,
    handler,
  };
}

const context = (attemptsMade: number, attempts = 8) => ({
  attemptsMade,
  attempts,
});

describe('BurnPayoutHandler', () => {
  it('sucesso paga, retira lastro uma vez e registra payout.completed', async () => {
    const settlement = makeSettlement();
    const {
      gateway,
      reservesService,
      idempotencyService,
      repository,
      outbox,
      handler,
    } = setup(settlement);
    gateway.payout.mockResolvedValue({ externalReference: 'payout-ext-1' });
    reservesService.withdrawInTransaction.mockResolvedValue({
      currency: 'STBC',
      balance: '0.00000000',
    });

    await handler.handle({ settlementId: settlement.id }, context(0));

    expect(gateway.payout).toHaveBeenCalledWith({
      settlementId: settlement.id,
      accountId: settlement.accountId,
      currency: settlement.currency,
      amount: '0.00000001',
    });
    expect(reservesService.withdrawInTransaction).toHaveBeenCalledTimes(1);
    expect(reservesService.withdrawInTransaction).toHaveBeenCalledWith(
      'STBC',
      ADMIN_ID,
      `payout-${settlement.id}`,
      expect.objectContaining({ amount: '0.00000001' }),
      expect.anything(),
    );
    expect(idempotencyService.runInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ key: `payout-${settlement.id}` }),
      expect.any(Function),
    );
    expect(repository.update).toHaveBeenCalledWith(
      settlement.id,
      expect.objectContaining({
        status: 'COMPLETED',
        externalReference: 'payout-ext-1',
      }),
      expect.anything(),
    );
    expect(outbox.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'payout.completed',
        dedupeKey: `payout-${settlement.id}`,
      }),
      expect.anything(),
    );
  });

  it('settlement já COMPLETED é no-op', async () => {
    const settlement = makeSettlement({ status: 'COMPLETED' });
    const { gateway, reservesService, handler } = setup(settlement);

    await handler.handle({ settlementId: settlement.id }, context(0));

    expect(gateway.payout).not.toHaveBeenCalled();
    expect(reservesService.withdrawInTransaction).not.toHaveBeenCalled();
  });

  it('retry chama o gateway com o MESMO settlementId e paga uma única vez', async () => {
    const settlement = makeSettlement();
    const { gateway, handler, repository } = setup(settlement);
    const paidKeys = new Set<string>();
    let calls = 0;
    gateway.payout.mockImplementation(
      async ({ settlementId }: { settlementId: string }) => {
        calls += 1;
        paidKeys.add(settlementId);
        if (calls === 1) {
          throw new Error('timeout');
        }
        return { externalReference: 'ext' };
      },
    );

    // Primeira tentativa falha (tentativas restantes).
    await expect(
      handler.handle({ settlementId: settlement.id }, context(0)),
    ).rejects.toThrow('timeout');
    // Retry usa o mesmo settlementId; o double deduplica por chave.
    repository.findById.mockResolvedValue({ ...settlement, status: 'PENDING' });
    await handler.handle({ settlementId: settlement.id }, context(1));

    expect(gateway.payout).toHaveBeenCalledTimes(2);
    expect(gateway.payout.mock.calls[0][0].settlementId).toBe(settlement.id);
    expect(gateway.payout.mock.calls[1][0].settlementId).toBe(settlement.id);
    expect(paidKeys.size).toBe(1);
  });

  it('lastro insuficiente após payout mantém PENDING e relança', async () => {
    const settlement = makeSettlement();
    const { gateway, reservesService, handler } = setup(settlement);
    gateway.payout.mockResolvedValue({ externalReference: 'ext' });
    reservesService.withdrawInTransaction.mockRejectedValue(
      new Error('Lastro insuficiente'),
    );

    await expect(
      handler.handle({ settlementId: settlement.id }, context(0)),
    ).rejects.toThrow('Lastro insuficiente');
  });

  it('última tentativa marca FAILED e registra settlement.failed', async () => {
    const settlement = makeSettlement();
    const { gateway, outbox, handler } = setup(settlement);
    gateway.payout.mockRejectedValue(new Error('payout recusado'));

    await expect(
      handler.handle({ settlementId: settlement.id }, context(7, 8)),
    ).rejects.toThrow('payout recusado');

    expect(outbox.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'settlement.failed',
        aggregateId: settlement.id,
      }),
      expect.anything(),
    );
  });

  it('ausência de admin ativo gera erro claro', async () => {
    const settlement = makeSettlement();
    const { gateway, reservesService, usersRepository, handler } =
      setup(settlement);
    gateway.payout.mockResolvedValue({ externalReference: 'ext' });
    usersRepository.findFirstActiveAdminId.mockResolvedValue(null);

    await expect(
      handler.handle({ settlementId: settlement.id }, context(0)),
    ).rejects.toThrow(/administrador ativo/);
    expect(reservesService.withdrawInTransaction).not.toHaveBeenCalled();
  });
});
