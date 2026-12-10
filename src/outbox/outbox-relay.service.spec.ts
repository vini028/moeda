import { OutboxRelayService } from './outbox-relay.service';
import type { OutboxEvent } from '../db/schema/outbox-events.schema';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES, WEBHOOK_DISPATCH_JOB } from '../queues/queue.constants';

function makeEvent(overrides: Partial<OutboxEvent> = {}): OutboxEvent {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    eventType: 'mint.completed',
    aggregateType: 'journal_entry',
    aggregateId: '22222222-2222-2222-2222-222222222222',
    payload: { amount: '0.00000001', currency: 'STBC' },
    dedupeKey: '22222222-2222-2222-2222-222222222222',
    status: 'PENDING',
    attempts: 0,
    availableAt: new Date('2026-01-01T00:00:00.000Z'),
    publishedAt: null,
    lastError: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('OutboxRelayService', () => {
  let repository: {
    transaction: jest.Mock;
    claimPending: jest.Mock;
    markPublished: jest.Mock;
    markFailed: jest.Mock;
  };
  let producer: { enqueue: jest.Mock };
  let relay: OutboxRelayService;

  beforeEach(() => {
    repository = {
      transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb({})),
      claimPending: jest.fn().mockResolvedValue([]),
      markPublished: jest.fn().mockResolvedValue(undefined),
      markFailed: jest.fn().mockResolvedValue(undefined),
    };
    producer = { enqueue: jest.fn().mockResolvedValue(undefined) };
    relay = new OutboxRelayService(repository as never, producer as never);
  });

  it('publica eventos pendentes com jobId determinístico por rota', async () => {
    const event = makeEvent();
    repository.claimPending.mockResolvedValue([event]);

    const published = await relay.publishPendingBatch(
      new Date('2026-01-01T00:05:00.000Z'),
    );

    expect(published).toBe(1);
    expect(producer.enqueue).toHaveBeenCalledTimes(2);
    expect(producer.enqueue).toHaveBeenNthCalledWith(
      1,
      QUEUE_NAMES.MINT_SETTLEMENT,
      'settle-mint',
      expect.objectContaining({ eventId: event.id, amount: '0.00000001' }),
      {
        jobId: deterministicJobId(
          QUEUE_NAMES.MINT_SETTLEMENT,
          event.eventType,
          event.aggregateId,
          event.dedupeKey,
        ),
      },
    );
    expect(producer.enqueue).toHaveBeenNthCalledWith(
      2,
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DISPATCH_JOB,
      expect.objectContaining({ eventId: event.id }),
      expect.objectContaining({
        jobId: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    );
    expect(repository.markPublished).toHaveBeenCalledWith(
      event.id,
      expect.any(Date),
      expect.anything(),
    );
  });

  it('falha no enqueue reagenda com backoff e mantém PENDING', async () => {
    const event = makeEvent({ attempts: 0 });
    repository.claimPending.mockResolvedValue([event]);
    producer.enqueue.mockRejectedValue(new Error('Redis fora'));

    const now = new Date('2026-01-01T00:00:00.000Z');
    const published = await relay.publishPendingBatch(now);

    expect(published).toBe(0);
    expect(repository.markFailed).toHaveBeenCalledTimes(1);
    const [, failure] = repository.markFailed.mock.calls[0];
    expect(failure.attempts).toBe(1);
    expect(failure.status).toBe('PENDING');
    expect(failure.availableAt.getTime()).toBeGreaterThan(now.getTime());
    expect(repository.markPublished).not.toHaveBeenCalled();
  });

  it('na 10ª falha marca FAILED', async () => {
    const event = makeEvent({ attempts: 9 });
    repository.claimPending.mockResolvedValue([event]);
    producer.enqueue.mockRejectedValue(new Error('Redis fora'));

    await relay.publishPendingBatch(new Date('2026-01-01T00:00:00.000Z'));

    const [, failure] = repository.markFailed.mock.calls[0];
    expect(failure.attempts).toBe(10);
    expect(failure.status).toBe('FAILED');
    expect(repository.markPublished).not.toHaveBeenCalled();
  });

  it('evento sem rota é marcado como publicado', async () => {
    const event = makeEvent({
      eventType: 'evento.sem.rota' as OutboxEvent['eventType'],
    });
    repository.claimPending.mockResolvedValue([event]);

    const published = await relay.publishPendingBatch();

    expect(published).toBe(1);
    expect(producer.enqueue).not.toHaveBeenCalled();
    expect(repository.markPublished).toHaveBeenCalledTimes(1);
  });

  it('segunda execução simultânea (running) retorna 0', async () => {
    let release: (value: number) => void = () => undefined;
    repository.transaction.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );

    const first = relay.publishPendingBatch();
    const second = await relay.publishPendingBatch();
    expect(second).toBe(0);

    release(0);
    await expect(first).resolves.toBe(0);
  });

  it('duas rotas: primeira ok e segunda falha → reagenda sem duplicar a primeira', async () => {
    const event = makeEvent();
    repository.claimPending
      .mockResolvedValueOnce([event])
      .mockResolvedValueOnce([event]);
    producer.enqueue
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('falha na segunda rota'))
      .mockResolvedValue(undefined);

    await relay.publishPendingBatch(new Date('2026-01-01T00:00:00.000Z'));
    expect(repository.markPublished).not.toHaveBeenCalled();
    expect(repository.markFailed).toHaveBeenCalledTimes(1);

    const firstMintJobId = producer.enqueue.mock.calls[0][3].jobId;

    // Reprocessa o mesmo evento; a primeira rota usa o mesmo jobId (não duplica).
    await relay.publishPendingBatch(new Date('2026-01-01T01:00:00.000Z'));
    expect(repository.markPublished).toHaveBeenCalledTimes(1);
    expect(producer.enqueue.mock.calls[2][3].jobId).toBe(firstMintJobId);
  });
});
