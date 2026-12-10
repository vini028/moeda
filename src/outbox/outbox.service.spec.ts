import { OutboxService } from './outbox.service';

describe('OutboxService', () => {
  it('record delega ao repository.insert com o executor da transação', async () => {
    const executor = { marker: 'tx' };
    const repository = { insert: jest.fn().mockResolvedValue(null) };
    const service = new OutboxService(repository as never);

    await service.record(
      {
        eventType: 'mint.completed',
        aggregateType: 'journal_entry',
        aggregateId: 'j-1',
        dedupeKey: 'j-1',
        payload: { amount: '0.00000001' },
      },
      executor as never,
    );

    expect(repository.insert).toHaveBeenCalledWith(
      {
        eventType: 'mint.completed',
        aggregateType: 'journal_entry',
        aggregateId: 'j-1',
        dedupeKey: 'j-1',
        payload: { amount: '0.00000001' },
      },
      executor,
    );
  });

  it('conflito (eventType, dedupeKey) retorna null sem erro', async () => {
    const repository = { insert: jest.fn().mockResolvedValue(null) };
    const service = new OutboxService(repository as never);

    await expect(
      service.record(
        {
          eventType: 'mint.completed',
          aggregateType: 'journal_entry',
          aggregateId: 'j-1',
          dedupeKey: 'j-1',
          payload: {},
        },
        {} as never,
      ),
    ).resolves.toBeNull();
  });
});
