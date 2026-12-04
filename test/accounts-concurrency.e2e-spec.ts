import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';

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

    async function createAccountWithCredit(
      token: string,
      initialCredit: string,
      currency = 'STBC',
    ) {
      const createRes = await request(server)
        .post('/accounts')
        .set('Authorization', `Bearer ${token}`)
        .send({ currency })
        .expect(201);

      const accountId: string = createRes.body.id;

      await request(server)
        .post(`/accounts/${accountId}/credit`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          amount: initialCredit,
          description: 'Saldo inicial de teste E2E',
        })
        .expect(200);

      return accountId;
    }

    it('deve aprovar apenas 1 de 2 débitos simultâneos que excedem o saldo total (100.00000000 vs 2x 70.00000000)', async () => {
      const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      const token = await registerAndLogin(`debit-conc-${suffix}@exemplo.com`);
      const accountId = await createAccountWithCredit(token, '100.00000000');

      const [res1, res2] = await Promise.all([
        request(server)
          .post(`/accounts/${accountId}/debit`)
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '70.00000000', description: 'Débito concorrente 1' }),
        request(server)
          .post(`/accounts/${accountId}/debit`)
          .set('Authorization', `Bearer ${token}`)
          .send({ amount: '70.00000000', description: 'Débito concorrente 2' }),
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 400]);

      const balanceRes = await request(server)
        .get(`/accounts/${accountId}/balance`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(Number(balanceRes.body.balance)).toBe(30);
    });

    it('deve executar transferências cruzadas simultâneas (A -> B e B -> A) entre dois usuários na mesma moeda (STBC)', async () => {
      const suffix = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
      const tokenA = await registerAndLogin(`xfer-a-${suffix}@exemplo.com`);
      const tokenB = await registerAndLogin(`xfer-b-${suffix}@exemplo.com`);

      const accountA = await createAccountWithCredit(
        tokenA,
        '100.00000000',
        'STBC',
      );
      const accountB = await createAccountWithCredit(
        tokenB,
        '100.00000000',
        'STBC',
      );

      const [resAtoB, resBtoA] = await Promise.all([
        request(server)
          .post(`/accounts/${accountA}/transfer`)
          .set('Authorization', `Bearer ${tokenA}`)
          .send({
            targetAccountId: accountB,
            amount: '40.00000000',
            description: 'Transferência A -> B',
          }),
        request(server)
          .post(`/accounts/${accountB}/transfer`)
          .set('Authorization', `Bearer ${tokenB}`)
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

      expect(Number(balA.body.balance)).toBe(85);
      expect(Number(balB.body.balance)).toBe(115);
    });
  },
);