import type { JobsOptions } from 'bullmq';

export const QUEUE_NAMES = {
  MINT_SETTLEMENT: 'mint-settlement',
  BURN_PAYOUT: 'burn-payout',
  RECONCILIATION: 'reconciliation',
  WEBHOOKS_NOTIFICATIONS: 'webhooks-notifications',
  MAINTENANCE: 'maintenance',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const ALL_QUEUE_NAMES: QueueName[] = [
  QUEUE_NAMES.MINT_SETTLEMENT,
  QUEUE_NAMES.BURN_PAYOUT,
  QUEUE_NAMES.RECONCILIATION,
  QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
  QUEUE_NAMES.MAINTENANCE,
];

export interface QueueDefinition {
  attempts: number;
  backoffDelayMs: number;
  concurrency: number;
  removeOnComplete: Required<JobsOptions>['removeOnComplete'];
  removeOnFail: Required<JobsOptions>['removeOnFail'];
}

/**
 * Per-queue reliability policy. The numbers live in one place so producers,
 * workers, documentation and tests cannot drift apart.
 */
export const QUEUE_DEFINITIONS: Record<QueueName, QueueDefinition> = {
  [QUEUE_NAMES.MINT_SETTLEMENT]: {
    attempts: 5,
    backoffDelayMs: 2_000,
    concurrency: 5,
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: false,
  },
  [QUEUE_NAMES.BURN_PAYOUT]: {
    attempts: 8,
    backoffDelayMs: 5_000,
    concurrency: 1,
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: false,
  },
  [QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS]: {
    attempts: 10,
    backoffDelayMs: 3_000,
    concurrency: 5,
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: false,
  },
  [QUEUE_NAMES.RECONCILIATION]: {
    attempts: 3,
    backoffDelayMs: 10_000,
    concurrency: 5,
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: false,
  },
  [QUEUE_NAMES.MAINTENANCE]: {
    attempts: 3,
    backoffDelayMs: 10_000,
    concurrency: 5,
    removeOnComplete: { age: 86_400, count: 1_000 },
    removeOnFail: false,
  },
};

export const MAINTENANCE_JOBS = {
  PURGE_USER_DELETIONS: 'purge-user-deletions',
  PURGE_IDEMPOTENCY_KEYS: 'purge-idempotency-keys',
} as const;

export const RECONCILIATION_JOB = 'reconcile-currency';
export const WEBHOOK_DISPATCH_JOB = 'dispatch-webhooks';
export const WEBHOOK_DELIVER_JOB = 'deliver-webhook';

export const RECONCILIATION_SCHEDULER_PREFIX = 'reconciliation-daily';
export const USER_DELETION_SCHEDULER_ID = 'purge-user-deletions';
export const IDEMPOTENCY_CLEANUP_SCHEDULER_ID = 'purge-idempotency-keys';
