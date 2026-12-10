import { PurgeIdempotencyKeysHandler } from './purge-idempotency-keys.handler';

const context = { attemptsMade: 0, attempts: 3 };

describe('PurgeIdempotencyKeysHandler', () => {
  it('chama purgeExpired e é idempotente entre execuções', async () => {
    const repository = { purgeExpired: jest.fn().mockResolvedValue(3) };
    const handler = new PurgeIdempotencyKeysHandler(repository as never);

    await handler.handle({}, context);
    await handler.handle({}, context);

    expect(repository.purgeExpired).toHaveBeenCalledTimes(2);
    expect(repository.purgeExpired).toHaveBeenCalledWith(expect.any(Date));
  });

  it('zero removidos não lança', async () => {
    const repository = { purgeExpired: jest.fn().mockResolvedValue(0) };
    const handler = new PurgeIdempotencyKeysHandler(repository as never);
    await expect(handler.handle({}, context)).resolves.toBeUndefined();
  });
});
