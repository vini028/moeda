import Redis from 'ioredis';

/**
 * Variant of ioredis used across the queue layer. Exposed as its own module so
 * the `maxRetriesPerRequest: null` rule is applied consistently.
 */
export const IORedis = Redis;
export type IORedis = Redis;

export function createRedisConnection(): IORedis {
  return new IORedis({
    host: process.env.REDIS_HOST ?? 'localhost',
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD,
    maxRetriesPerRequest: null,
  });
}
