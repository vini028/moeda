import { PurgeUserDeletionsHandler } from './purge-user-deletions.handler';

const context = { attemptsMade: 0, attempts: 3 };

describe('PurgeUserDeletionsHandler', () => {
  it('chama purgeExpiredDeletions e é idempotente entre execuções', async () => {
    const usersService = {
      purgeExpiredDeletions: jest
        .fn()
        .mockResolvedValue({ purged: ['u1'], skipped: [] }),
    };
    const handler = new PurgeUserDeletionsHandler(usersService as never);

    await handler.handle({}, context);
    await handler.handle({}, context);

    expect(usersService.purgeExpiredDeletions).toHaveBeenCalledTimes(2);
    expect(usersService.purgeExpiredDeletions).toHaveBeenCalledWith(
      expect.any(Date),
    );
  });

  it('não propaga erro quando não há nada a purgar', async () => {
    const usersService = {
      purgeExpiredDeletions: jest
        .fn()
        .mockResolvedValue({ purged: [], skipped: ['u2'] }),
    };
    const handler = new PurgeUserDeletionsHandler(usersService as never);

    await expect(handler.handle({}, context)).resolves.toBeUndefined();
  });
});
