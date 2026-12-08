import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

/** Builds a valid `Idempotency-Key` header value (8–255 safe characters). */
export function idempotencyKey(): string {
  return randomUUID();
}

/**
 * Funds a USER account through the real Fase 6 flow: an admin deposits backing
 * into the currency reserve and then mints against it. Mint requires a reserve
 * that covers the net issuance, so both steps are required.
 */
export async function fundAccount(
  app: INestApplication,
  adminToken: string,
  accountId: string,
  amount: string,
  currency = 'STBC',
): Promise<Record<string, unknown>> {
  const server = app.getHttpServer();

  await request(server)
    .post(`/reserves/${currency}/deposits`)
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Idempotency-Key', idempotencyKey())
    .send({ amount, description: 'Aporte de lastro E2E' })
    .expect(200);

  const mint = await request(server)
    .post('/issuance/mint')
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Idempotency-Key', idempotencyKey())
    .send({ accountId, amount, description: 'Emissão E2E' })
    .expect(200);

  return mint.body as Record<string, unknown>;
}

/** Admin issuance call (mint/burn) with a fresh idempotency key. */
export function issuance(
  app: INestApplication,
  adminToken: string,
  operation: 'mint' | 'burn',
  body: Record<string, unknown>,
) {
  return request(app.getHttpServer())
    .post(`/issuance/${operation}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .set('Idempotency-Key', idempotencyKey())
    .send(body);
}

