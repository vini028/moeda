import { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';
const runRealDb = process.env.E2E_USE_REAL_DB === 'true';

describe('Ledger Audit (e2e)', () => {
  let context: TestAppContext;
  let app: INestApplication;

  beforeEach(async () => {
    context = await createTestApp();
    app = context.app;
  });

  afterEach(async () => {
    await app.close();
  });

  async function registerClient(
    name = 'Audit Client',
    email = 'audit-client@example.com',
  ) {
    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name, email, password })
      .expect(201);

    return {
      id: response.body.user.id as string,
      token: response.body.accessToken as string,
    };
  }

  async function loginAdmin(): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);

    return response.body.accessToken as string;
  }

  async function createAccount(token: string, currency = 'STBC') {
    const response = await request(app.getHttpServer())
      .post('/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency })
      .expect(201);

    return response.body as { id: string; currency: string };
  }

  describe('GET /ledger/audit/:currency', () => {
    it('retorna 401 sem token Bearer', async () => {
      await request(app.getHttpServer()).get('/ledger/audit/STBC').expect(401);
    });

    it('retorna 403 quando chamado por um client', async () => {
      const client = await registerClient();

      await request(app.getHttpServer())
        .get('/ledger/audit/STBC')
        .set('Authorization', `Bearer ${client.token}`)
        .expect(403);
    });

    it('retorna 200 com { ok: true, violations: [] } para admin em estado consistente', async () => {
      const client = await registerClient();
      const account = await createAccount(client.token, 'STBC');
      const adminToken = await loginAdmin();

      await request(app.getHttpServer())
        .post(`/accounts/${account.id}/credit`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amount: '25.50000000', description: 'Crédito inicial audit' })
        .expect(200);

      const response = await request(app.getHttpServer())
        .get('/ledger/audit/stbc')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(response.body).toEqual({
        ok: true,
        violations: [],
      });
    });

    it('retorna 400 para moeda inválida', async () => {
      const adminToken = await loginAdmin();

      await request(app.getHttpServer())
        .get('/ledger/audit/a')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
    });

    (runRealDb ? it : it.skip)(
      'detecta corrupção induzida via SQL direto (account_mismatch e global_balance)',
      async () => {
        const client = await registerClient(
          'Corrupt User',
          'corrupt@example.com',
        );
        const account = await createAccount(client.token, 'STBC');
        const adminToken = await loginAdmin();

        await request(app.getHttpServer())
          .post(`/accounts/${account.id}/credit`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            amount: '50.00000000',
            description: 'Crédito antes da corrupção',
          })
          .expect(200);

        const db = app.get<{
          transaction: <T>(
            callback: (tx: {
              execute: (query: unknown) => Promise<unknown>;
            }) => Promise<T>,
          ) => Promise<T>;
        }>('DrizzleDatabase');

        try {
          await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL session_replication_role = replica`);
            await tx.execute(
              sql`UPDATE accounts SET balance = '999.00000000' WHERE id = ${account.id}`,
            );
          });

          const response = await request(app.getHttpServer())
            .get('/ledger/audit/STBC')
            .set('Authorization', `Bearer ${adminToken}`)
            .expect(200);

          expect(response.body.ok).toBe(false);
          expect(response.body.violations).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                type: 'account_mismatch',
                details: expect.objectContaining({
                  accountId: account.id,
                  accountType: 'USER',
                  expected: '50.00000000',
                  actual: '999.00000000',
                }),
              }),
              expect.objectContaining({
                type: 'global_balance',
                details: expect.objectContaining({
                  currency: 'STBC',
                  netBalance: '949.00000000',
                }),
              }),
            ]),
          );
        } finally {
          await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL session_replication_role = replica`);
            await tx.execute(
              sql`TRUNCATE TABLE ledger_postings, journal_entries, accounts, users CASCADE`,
            );
          });
        }
      },
    );
  });
});
