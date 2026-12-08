import type { Response } from 'express';
import { IdempotentResult } from './idempotency.service';

/**
 * Applies the replay header and the stored status code, then returns only the
 * body so controllers stay a single, thin call.
 */
export function sendIdempotent<T>(
  response: Response,
  result: IdempotentResult<T>,
): T {
  if (result.replayed) {
    response.setHeader('Idempotent-Replayed', 'true');
  }
  response.status(result.status);
  return result.body;
}
