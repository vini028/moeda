import { OutboxEventType } from '../db/schema/outbox-events.schema';
import { QUEUE_NAMES, WEBHOOK_DISPATCH_JOB } from '../queues/queue.constants';

export interface OutboxRoute {
  queue: string;
  jobName: string;
}

/**
 * Single routing map: event type -> destination queues/jobs.
 *
 * - mint/burn complete asynchronously in their own settlement queue;
 * - every event also fans out to webhooks/notifications;
 * - reconciliation failures notify through the same webhook pipeline.
 */
export const OUTBOX_ROUTING: Record<OutboxEventType, OutboxRoute[]> = {
  'mint.completed': [
    { queue: QUEUE_NAMES.MINT_SETTLEMENT, jobName: 'settle-mint' },
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'burn.completed': [
    { queue: QUEUE_NAMES.BURN_PAYOUT, jobName: 'settle-burn' },
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'transfer.completed': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'hold.created': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'hold.released': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'hold.captured': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'payout.completed': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'settlement.failed': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'reconciliation.failed': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
  'user.deletion_requested': [
    {
      queue: QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      jobName: WEBHOOK_DISPATCH_JOB,
    },
  ],
};
