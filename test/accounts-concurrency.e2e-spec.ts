import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { expectLedgerConsistent } from './helpers/ledger-consistency';
import { fundAccount, idempotencyKey } from './helpers/fund-account';

const runRealDbConcurrency = process.env.E2E_USE_REAL_DB === 'true';

(runRealDbConcurrency ? describe : describe.skip)(
  'Concorrência real no PostgreSQL (/accounts)',
  () => {
    let app: INestApplication;
    let server: ReturnType<INestApplication['getHttpServer']>;

    beforeAll(async () => {
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      app = moduleFixture.createNestApplication();
      await app.init();
      server = app.getHttpServer();
    });

    afterAll(async () => {
      await app.close();
    });

    async function registerAndLogin(email: string) {
      const password = 'password123';
      const registerRes = await request(server)
        .post('/auth/register')
        .send({
          name: 'Concorrência Teste',
          email,
          password,
        });

      let accessToken: string | undefined = registerRes.body?.accessToken;
      if (!accessToken) {
        const loginRes = await request(server)
          .post('/auth/login')
          .send({ email, password });
        accessToken = loginRes.body?.accessToken;
      }

      if (!accessToken) {
        throw new Error(`Não foi possível obter accessToken para ${email}`);
      }

      return accessToken;
    }

    async function loginAdmin() {
      const loginRes = await request(server)
        .post('/auth/login')
        .send({
          email: process.env.ADMIN_EMAIL,
          password: process.env.ADMIN_PASSWORD,
        });

      if (!loginRes.body?.accessToken) {
        throw new Error(
          'Não foi possível autenticar o administrador. Recrie o banco de teste para semear o admin.',
        );
      }

      return loginRes.body.accessToken as string;
    }

    async function createAccountWithCredit(
      token: string,
      adminToken: string,
      initialCredit: string,
      currency = 'STBC',
    ) {
      const createRes = await request(server)
        .post('/accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ currency })
        .expect(201);

      const accountId: string = createRes.body.id;

      await fundAccount(app, adminToken, accountId, initialCredit, currency);

      return accountId;
    }

    it('deve aprovar apenas 1 de 2 débitos simultâneos que excedem o saldo total (100.00000000 vs 2x 70.00000000)', async () => {
      const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      const token = await registerAndLogin(`debit-conc-${suffix}@exemplo.com`);
      const adminToken = await loginAdmin();
      const accountId = await createAccountWithCredit(
        token,
        adminToken,
        '100.00000000',
      );

      const [res1, res2] = await Promise.all([
        request(server)
          .post('/issuance/burn')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', idempotencyKey())
          .send({ accountId, amount: '70.00000000', description: 'Queima concorrente 1' }),
        request(server)
          .post('/issuance/burn')
          .set('Authorization', `Bearer ${adminToken}`)
          .set('Idempotency-Key', idempotencyKey())
          .send({ accountId, amount: '70.00000000', description: 'Queima concorrente 2' }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const balanceRes = await request(server)
        .get(`/accounts/${accountId}/balance`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(balanceRes.body.balance).toBe('30.00000000');
      await expectLedgerConsistent(app, 'STBC');
    });

    it('deve executar transferências cruzadas simultâneas (A -> B e B -> A) entre dois usuários na mesma moeda (STBC)', async () => {
      const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      const tokenA = await registerAndLogin(`xfer-a-${suffix}@exemplo.com`);
      const tokenB = await registerAndLogin(`xfer-b-${suffix}@exemplo.com`);
      const adminToken = await loginAdmin();

      const accountA = await createAccountWithCredit(
        tokenA,
        adminToken,
        '100.00000000',
        'STBC',
      );
      const accountB = await createAccountWithCredit(
        tokenB,
        adminToken,
        '100.00000000',
        'STBC',
      );

      const [resAtoB, resBtoA] = await Promise.all([
        request(server)
          .post(`/accounts/${accountA}/transfer`)
          .set('Authorization', `Bearer ${tokenA}`)
          .set('Idempotency-Key', idempotencyKey())
          .send({
            targetAccountId: accountB,
            amount: '40.00000000',
            description: 'Transferência A -> B',
          }),
        request(server)
          .post(`/accounts/${accountB}/transfer`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('Idempotency-Key', idempotencyKey())
          .send({
            targetAccountId: accountA,
            amount: '25.00000000',
            description: 'Transferência B -> A',
          }),
      ]);

      expect([resAtoB.status, resBtoA.status].every((s) => s === 200)).toBe(
        true,
      );

      const [balA, balB] = await Promise.all([
        request(server)
          .get(`/accounts/${accountA}/balance`)
          .set('Authorization', `Bearer ${tokenA}`)
          .expect(200),
        request(server)
          .get(`/accounts/${accountB}/balance`)
          .set('Authorization', `Bearer ${tokenB}`)
          .expect(200),
      ]);

      expect(balA.body.balance).toBe('85.00000000');
      expect(balB.body.balance).toBe('115.00000000');
      await expectLedgerConsistent(app, 'STBC');
    });
  },
);