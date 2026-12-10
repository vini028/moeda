import { QueueStatsService } from './queue-stats.service';
import type { QueueStats } from './queue-backend';

describe('QueueStatsService', () => {
  it('devolve as estatísticas agregadas por fila', async () => {
    const stats: QueueStats[] = [
      {
        queue: 'mint-settlement',
        counts: {
          waiting: 1,
          active: 0,
          delayed: 0,
          failed: 0,
          completed: 10,
        },
      },
      {
        queue: 'burn-payout',
        counts: {
          waiting: 0,
          active: 1,
          delayed: 2,
          failed: 1,
          completed: 3,
        },
      },
    ];
    const producer = { getStats: jest.fn().mockResolvedValue(stats) };
    const service = new QueueStatsService(producer as never);

    await expect(service.getStats()).resolves.toEqual(stats);
    expect(producer.getStats).toHaveBeenCalled();
  });
});
