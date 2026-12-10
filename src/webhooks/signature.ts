import { createHmac } from 'node:crypto';

/**
 * Signs `${timestamp}.${body}` with the endpoint secret. The secret is never
 * part of the payload; only the derived HMAC leaves the process.
 */
export function signWebhookPayload(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const digest = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}
