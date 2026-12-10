import { createHash } from 'node:crypto';

/**
 * BullMQ rejects custom job ids containing `:`, so the deterministic id is a
 * pure lowercase hex sha256 digest. The same logical event always maps to the
 * same id, which turns at-least-once publishing into a single queued job.
 */
export function deterministicJobId(
  queue: string,
  eventType: string,
  aggregateId: string,
  dedupeKey: string,
): string {
  return createHash('sha256')
    .update(`${queue}|${eventType}|${aggregateId}|${dedupeKey}`)
    .digest('hex');
}
