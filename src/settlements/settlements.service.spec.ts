import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SettlementsService } from './settlements.service';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES } from '../queues/queue.constants';
import type { Settlement } from '../db/schema/settlements.schema';

function makeSettlement(overrides: Partial<Settlement> = {}): Settlement {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    kind: 'BURN_PAYOUT',
    journalEntryId: '22222222-2222-2222-2222-222222222222',
    accountId: '33333333-3333-3333-3333-333333333333',
    currency: 'STBC',
    amount: '0.00000001',
    status: 'FAILED',
    attempts: 2,
    externalReference: null,
    lastError: 'erro anterior',
    createdAt: new Date(),
    updatedAt: new Date(),
    completedAt: null,
    ...overrides,
  };
}

function setup() {
  const repository = {
    findById: jest.fn(),
    findByIdForUpdate: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    list: jest.fn(),
  };
  const idempotencyService = {
    run: jest.fn(async (_input: unknown, work: (tx: unknown) => unknown) =>
      work({}),
    ),
  };
  const producer = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const service = new SettlementsService(
    repository as never,
    idempotencyService as never,
    producer as never,
  );
  return { repository, idempotencyService, producer, service };
}

describe('SettlementsService', () => {
  it('retry só aceita FAILED', async () => {
    const { repository, service } = setup();
    repository.findByIdForUpdate.mockResolvedValue(
      makeSettlement({ status: 'COMPLETED' }),
    );

    await expect(service.retry('actor', 'key', 'id')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('retry enfileira com jobId derivado da tentativa manual', async () => {
    const settlement = makeSettlement({ attempts: 2 });
    const { repository, producer, service } = setup();
    repository.findByIdForUpdate.mockResolvedValue(settlement);
    repository.update.mockResolvedValue({
      ...settlement,
      status: 'PENDING',
      attempts: 3,
    });

    const result = await service.retry('actor', 'idem-key', settlement.id);

    const expectedJobId = deterministicJobId(
      QUEUE_NAMES.BURN_PAYOUT,
      settlement.kind,
      settlement.id,
      'manual-3',
    );
    expect(producer.enqueue).toHaveBeenCalledWith(
      QUEUE_NAMES.BURN_PAYOUT,
      'settle-burn',
      { settlementId: settlement.id },
      { jobId: expectedJobId },
    );
    expect(result.body.jobId).toBe(expectedJobId);
    expect(repository.update).toHaveBeenCalledWith(
      settlement.id,
      expect.objectContaining({
        status: 'PENDING',
        attempts: 3,
        lastError: null,
      }),
      expect.anything(),
    );
  });

  it('retry de mint usa a fila mint-settlement', async () => {
    const settlement = makeSettlement({ kind: 'MINT', attempts: 0 });
    const { repository, producer, service } = setup();
    repository.findByIdForUpdate.mockResolvedValue(settlement);
    repository.update.mockResolvedValue({ ...settlement, status: 'PENDING' });

    await service.retry('actor', 'key', settlement.id);

    expect(producer.enqueue).toHaveBeenCalledWith(
      QUEUE_NAMES.MINT_SETTLEMENT,
      'settle-mint',
      { settlementId: settlement.id },
      expect.objectContaining({
        jobId: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    );
  });

  it('retry de settlement inexistente retorna 404', async () => {
    const { repository, service } = setup();
    repository.findByIdForUpdate.mockResolvedValue(null);

    await expect(
      service.retry('actor', 'key', 'missing'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('findOne inexistente retorna 404', async () => {
    const { repository, service } = setup();
    repository.findById.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('list delega ao repositório', async () => {
    const { repository, service } = setup();
    repository.list.mockResolvedValue([makeSettlement()]);

    await expect(
      service.list({ status: 'FAILED', limit: 10, offset: 0 }),
    ).resolves.toHaveLength(1);
    expect(repository.list).toHaveBeenCalledWith({
      status: 'FAILED',
      limit: 10,
      offset: 0,
    });
  });
});
