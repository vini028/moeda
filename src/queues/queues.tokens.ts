export const QUEUE_BACKEND = Symbol('QUEUE_BACKEND');
export const QUEUE_DRIVER = Symbol('QUEUE_DRIVER');

export type QueueDriver = 'bullmq' | 'memory';

export function resolveQueueDriver(): QueueDriver {
  if (process.env.QUEUES_DRIVER === 'memory') {
    return 'memory';
  }
  if (process.env.QUEUES_DRIVER === 'bullmq') {
    return 'bullmq';
  }
  return process.env.NODE_ENV === 'test' ? 'memory' : 'bullmq';
}
