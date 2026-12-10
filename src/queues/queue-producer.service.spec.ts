import { QueueProducerService } from './queue-producer.service';

function setup() {
  const backend = {
    enqueue: jest.fn().mockResolvedValue('job-id'),
    upsertScheduler: jest.fn().mockResolvedValue(undefined),
    getStats: jest.fn().mockResolvedValue([]),
    shutdown: jest.fn().mockResolvedValue(undefined),
  };
  const service = new QueueProducerService(backend as never);
  return { backend, service };
}

describe('QueueProducerService', () => {
  it('repassa queue, name, data e opções (jobId/delay) ao backend', async () => {
    const { backend, service } = setup();

    const result = await service.enqueue(
      'mint-settlement',
      'settle-mint',
      { settlementId: 's1', amount: '0.00000001' },
      { jobId: 'abc', delay: 1000 },
    );

    expect(result).toBe('job-id');
    expect(backend.enqueue).toHaveBeenCalledWith(
      'mint-settlement',
      'settle-mint',
      { settlementId: 's1', amount: '0.00000001' },
      { jobId: 'abc', delay: 1000 },
    );
  });

  it('usa opções vazias quando não informadas', async () => {
    const { backend, service } = setup();
    await service.enqueue('q', 'n', {});
    expect(backend.enqueue).toHaveBeenCalledWith('q', 'n', {}, {});
  });

  it('upsertScheduler repassa o scheduler ao backend', async () => {
    const { backend, service } = setup();
    await service.upsertScheduler('maintenance', 'purge', '0 3 * * *', {
      a: 1,
    });
    expect(backend.upsertScheduler).toHaveBeenCalledWith(
      'maintenance',
      'purge',
      '0 3 * * *',
      { a: 1 },
    );
  });

  it('getStats e shutdown delegam ao backend', async () => {
    const { backend, service } = setup();
    await expect(service.getStats()).resolves.toEqual([]);
    expect(backend.getStats).toHaveBeenCalled();

    await service.onApplicationShutdown();
    expect(backend.shutdown).toHaveBeenCalled();
  });

  it('falha no shutdown não propaga', async () => {
    const { backend, service } = setup();
    backend.shutdown.mockRejectedValue(new Error('conn'));
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
  });
});
