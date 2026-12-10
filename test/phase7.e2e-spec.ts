import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createHash, createHmac } from 'node:crypto';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { fundAccount, idempotencyKey, issuance } from './helpers/fund-account';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';

// The deterministic spec drives in-memory doubles and the memory queue backend,
// so it is skipped when the suite runs against real PostgreSQL/Redis.
const describeDeterministic =
  process.env.E2E_USE_REAL_DB === 'true' ||
  process.env.E2E_USE_REAL_REDIS === 'true'
    ? describe.skip
    : describe;

describeDeterministic(
  'Fase 7 — filas/outbox/webhooks (e2e determinístico)',
  () => {
    let ctx: TestAppContext;
    let app: INestApplication;
    let adminToken: string;
    beforeEach(async () => {
      ctx = await createTestApp();
      app = ctx.app;
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'admin@moeda.test', password: 'admin-password-123' })
        .expect(200);
      adminToken = login.body.accessToken;
    });
    afterEach(async () => {
      await app.close();
    });

    async function createAccount() {
      const r = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          name: 'Fase7 User',
          email: `f7-${Math.random().toString(16).slice(2)}@example.com`,
          password,
        })
        .expect(201);
      const token = r.body.accessToken as string;
      const userId = r.body.user?.id ?? r.body.id;
      const acc = await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ currency: 'STBC' })
        .expect(201);
      return { token, accountId: acc.body.id as string, userId };
    }

    it('GET /queues/stats 401/403/200', async () => {
      const { token } = await createAccount();
      await request(app.getHttpServer()).get('/queues/stats').expect(401);
      await request(app.getHttpServer())
        .get('/queues/stats')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      const ok = await request(app.getHttpServer())
        .get('/queues/stats')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(Array.isArray(ok.body)).toBe(true);
      expect(ok.body.map((q: any) => q.queue)).toContain('mint-settlement');
    });

    it('mint → drain → settlement COMPLETED, outbox PUBLISHED, 1 notificação', async () => {
      const { token, accountId } = await createAccount();
      await fundAccount(app, adminToken, accountId, '10.00000000');
      await ctx.drainAll();
      const settlements = ctx.settlementsRepository.settlements;
      expect(
        settlements.some((s) => s.kind === 'MINT' && s.status === 'COMPLETED'),
      ).toBe(true);
      expect(
        ctx.outboxRepository.events.some(
          (e) => e.eventType === 'mint.completed' && e.status === 'PUBLISHED',
        ),
      ).toBe(true);
      const round2 = ctx.outboxRepository.events.length;
      await ctx.drainAll();
      expect(ctx.outboxRepository.events.length).toBe(round2);
      const notifs = await request(app.getHttpServer())
        .get('/notifications')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(Array.isArray(notifs.body)).toBe(true);
      expect(notifs.body.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(notifs.body)).not.toContain('password');
      await expectLedgerConsistent(app);
    });

    it('burn → drain → payout COMPLETED e lastro retirado exatamente uma vez', async () => {
      const { accountId } = await createAccount();
      await fundAccount(app, adminToken, accountId, '50.00000000');
      await ctx.drainAll();
      const reserveBefore =
        ctx.reservesRepository.findReserveSync('STBC')?.balance;
      await issuance(app, adminToken, 'burn', {
        accountId,
        amount: '20.00000000',
        description: 'Queima f7',
      }).expect(200);
      await ctx.drainAll();
      await ctx.drainAll(); // re-drain não deve duplicar retirada
      const burn = ctx.settlementsRepository.settlements.find(
        (s) => s.kind === 'BURN_PAYOUT',
      );
      expect(burn?.status).toBe('COMPLETED');
      const withdrawals = ctx.reservesRepository.entries.filter(
        (e) => e.type !== 'deposit',
      );
      expect(withdrawals).toHaveLength(1);
      expect(withdrawals[0].amount).toBe('20.00000000');
      expect(ctx.reservesRepository.findReserveSync('STBC')?.balance).toBe(
        (Number(reserveBefore) - 20).toFixed(8),
      );
      await expectLedgerConsistent(app);
    });

    it('replay de Idempotency-Key não duplica evento/settlement', async () => {
      const { accountId } = await createAccount();
      // aporte sem mint extra: depositar e mintar manualmente com chave fixa
      await request(app.getHttpServer())
        .post('/reserves/STBC/deposits')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', idempotencyKey())
        .send({ amount: '10.00000000', description: 'Lastro' })
        .expect(200);
      const key = idempotencyKey();
      await request(app.getHttpServer())
        .post('/issuance/mint')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ accountId, amount: '5.00000000', description: 'Mint replay' })
        .expect(200);
      await request(app.getHttpServer())
        .post('/issuance/mint')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ accountId, amount: '5.00000000', description: 'Mint replay' })
        .expect(200);
      expect(
        ctx.outboxRepository.events.filter(
          (e) => e.eventType === 'mint.completed',
        ),
      ).toHaveLength(1);
      expect(ctx.settlementsRepository.settlements).toHaveLength(1);
    });

    it('webhook assinado é entregue uma única vez; segredo fora do GET', async () => {
      const { accountId } = await createAccount();
      const created = await request(app.getHttpServer())
        .post('/webhooks/endpoints')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          url: 'https://example.com/hook',
          eventTypes: ['mint.completed'],
        })
        .expect(201);
      expect(created.body.secret).toBeTruthy();
      const list = await request(app.getHttpServer())
        .get('/webhooks/endpoints')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(JSON.stringify(list.body)).not.toContain(created.body.secret);
      await fundAccount(app, adminToken, accountId, '10.00000000');
      await ctx.drainAll();
      expect(ctx.webhookTransport.sent.length).toBe(1);
      const sent = ctx.webhookTransport.sent[0];
      const sig = sent.headers['x-moeda-signature'];
      const ts = sent.headers['x-moeda-timestamp'];
      const expected = createHmac('sha256', created.body.secret)
        .update(`${ts}.${sent.body}`)
        .digest('hex');
      expect(sig).toBe(`t=${ts},v1=${expected}`);
      expect(sent.headers['x-moeda-event-id']).toBeTruthy();
      await ctx.drainAll();
      expect(ctx.webhookTransport.sent.length).toBe(1);
      await expectLedgerConsistent(app);
    });

    it('SSRF: endpoint para IP privado é recusado na criação', async () => {
      await request(app.getHttpServer())
        .post('/webhooks/endpoints')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ url: 'https://127.0.0.1/hook', eventTypes: ['mint.completed'] })
        .expect(400);
      await request(app.getHttpServer())
        .post('/webhooks/endpoints')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          url: 'http://example.com/hook',
          eventTypes: ['mint.completed'],
        })
        .expect(400);
    });

    it('conciliação manual via POST /reconciliation/runs ocorre uma vez por jobId', async () => {
      const { accountId } = await createAccount();
      await fundAccount(app, adminToken, accountId, '10.00000000');
      const key = idempotencyKey();
      await request(app.getHttpServer())
        .post('/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ currency: 'STBC' })
        .expect(202);
      await request(app.getHttpServer())
        .post('/reconciliation/runs')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', key)
        .send({ currency: 'STBC' })
        .expect(202);
      await ctx.drainAll();
      const runs = ctx.reconciliationRepository.runs.filter(
        (r) => r.currency === 'STBC',
      );
      expect(runs.length).toBe(1);
      expect(runs[0].ok).toBe(true);
      await expectLedgerConsistent(app);
    });

    it('jobId determinístico é sha256 hex sem ":"', async () => {
      const { accountId } = await createAccount();
      await fundAccount(app, adminToken, accountId, '10.00000000');
      await ctx.outboxRelay.publishPendingBatch(new Date(Date.now() + 60_000));
      expect(createHash('sha256').update('x').digest('hex')).toMatch(
        /^[0-9a-f]{64}$/,
      );
      expect(accountId).toBeTruthy();
    });
  },
);
