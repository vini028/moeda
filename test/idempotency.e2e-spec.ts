import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { idempotencyKey } from './helpers/fund-account';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';

describe('Idempotência (e2e)', () => {
  let context: TestAppContext;
  let app: INestApplication;
  let adminToken: string;

  beforeEach(async () => {
    context = await createTestApp();
    app = context.app;

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: adminEmail, password: adminPassword })
      .expect(200);
    adminToken = login.body.accessToken as string;
  });

  afterEach(async () => {
    await app.close();
  });

  async function createUserAccount(email = 'idem@example.com') {
    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name: 'Idem User', email, password })
      .expect(201);
    const token = registered.body.accessToken as string;

    const account = await request(app.getHttpServer())
      .post('/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'STBC' })
      .expect(201);

    return { token, accountId: account.body.id as string };
  }

  async function depositBacking(amount: string) {
    await request(app.getHttpServer())
      .post('/reserves/STBC/deposits')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount, description: 'Lastro para idempotência' })
      .expect(200);
  }

  function mint(accountId: string, amount: string, key?: string) {
    const call = request(app.getHttpServer())
      .post('/issuance/mint')
      .set('Authorization', `Bearer ${adminToken}`);
    if (key !== undefined) {
      call.set('Idempotency-Key', key);
    }
    return call.send({ accountId, amount, description: 'Emissão idempotente' });
  }

  it('replays the stored response with the Idempotent-Replayed header and a single effect', async () => {
    const { token, accountId } = await createUserAccount();
    await depositBacking('100.00000000');
    const key = idempotencyKey();

    const first = await mint(accountId, '10.00000000', key).expect(200);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const second = await mint(accountId, '10.00000000', key).expect(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body).toEqual(first.body);

    const balance = await request(app.getHttpServer())
      .get(`/accounts/${accountId}/balance`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(balance.body.balance).toBe('10.00000000');
  });

  it('rejects key reuse with a different payload (422)', async () => {
    const { accountId } = await createUserAccount();
    await depositBacking('100.00000000');
    const key = idempotencyKey();

    await mint(accountId, '10.00000000', key).expect(200);

    const response = await mint(accountId, '20.00000000', key).expect(422);
    expect(response.body.message).toBe(
      'Idempotency-Key reutilizada com um payload diferente',
    );
  });

  it('requires a valid Idempotency-Key header', async () => {
    const { accountId } = await createUserAccount();
    await depositBacking('100.00000000');

    const missing = await mint(accountId, '10.00000000').expect(400);
    expect(missing.body.message).toBe('Cabeçalho Idempotency-Key obrigatório');

    const invalid = await mint(accountId, '10.00000000', 'abc').expect(400);
    expect(invalid.body.message).toBe('Cabeçalho Idempotency-Key obrigatório');
  });

  it('serialises concurrent requests with the same key into one effect', async () => {
    const { token, accountId } = await createUserAccount();
    await depositBacking('100.00000000');
    const key = idempotencyKey();

    const [a, b] = await Promise.all([
      mint(accountId, '35.00000000', key),
      mint(accountId, '35.00000000', key),
    ]);

    expect([a.status, b.status]).toEqual([200, 200]);
    const replays = [a, b].filter(
      (response) => response.headers['idempotent-replayed'] === 'true',
    );
    expect(replays).toHaveLength(1);

    const balance = await request(app.getHttpServer())
      .get(`/accounts/${accountId}/balance`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(balance.body.balance).toBe('35.00000000');
  });

  it('executes once per distinct key', async () => {
    const { token, accountId } = await createUserAccount();
    await depositBacking('100.00000000');

    await mint(accountId, '10.00000000', idempotencyKey()).expect(200);
    await mint(accountId, '10.00000000', idempotencyKey()).expect(200);

    const balance = await request(app.getHttpServer())
      .get(`/accounts/${accountId}/balance`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(balance.body.balance).toBe('20.00000000');
  });
});
