import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { idempotencyKey, issuance } from './helpers/fund-account';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';

describe('Reservas (e2e)', () => {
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

  async function createAccount() {
    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'Reserve User',
        email: `reserve-${Math.random().toString(16).slice(2)}@example.com`,
        password,
      })
      .expect(201);
    const token = registered.body.accessToken as string;

    const account = await request(app.getHttpServer())
      .post('/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'STBC' })
      .expect(201);

    return { token, accountId: account.body.id as string };
  }

  function deposit(amount: string, key = idempotencyKey()) {
    return request(app.getHttpServer())
      .post('/reserves/STBC/deposits')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key)
      .send({ amount, description: 'Aporte E2E' });
  }

  function withdraw(amount: string) {
    return request(app.getHttpServer())
      .post('/reserves/STBC/withdrawals')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount, description: 'Retirada E2E' });
  }

  function summary() {
    return request(app.getHttpServer())
      .get('/reserves/STBC')
      .set('Authorization', `Bearer ${adminToken}`);
  }

  it('returns 403 for a client', async () => {
    const { token } = await createAccount();

    await request(app.getHttpServer())
      .post('/reserves/STBC/deposits')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount: '10.00000000', description: 'Tentativa' })
      .expect(403);
  });

  it('deposits backing and exposes the reserve summary', async () => {
    await deposit('100.00000000').expect(200);

    const response = await summary().expect(200);
    expect(response.body).toEqual({
      currency: 'STBC',
      reserveBalance: '100.00000000',
      netIssuance: '0.00000000',
      availableBacking: '100.00000000',
    });
    await expectLedgerConsistent(app);
  });

  it('replays an idempotent deposit without duplicating the reserve', async () => {
    const key = idempotencyKey();

    await deposit('50.00000000', key).expect(200);
    const replay = await deposit('50.00000000', key).expect(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');

    const response = await summary().expect(200);
    expect(response.body.reserveBalance).toBe('50.00000000');
    await expectLedgerConsistent(app);
  });

  it('mint requires backing and cannot exceed the registered reserve', async () => {
    const { accountId } = await createAccount();

    const noBacking = await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '10.00000000',
      description: 'Sem lastro',
    }).expect(409);
    expect(noBacking.body.message).toBe('Lastro insuficiente para a emissão');

    await deposit('50.00000000').expect(200);

    await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '50.00000001',
      description: 'Acima do lastro',
    }).expect(409);

    await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '50.00000000',
      description: 'No limite do lastro',
    }).expect(200);
    await expectLedgerConsistent(app);
  });

  it('withdrawal cannot take the reserve below net issuance', async () => {
    const { accountId } = await createAccount();

    await deposit('100.00000000').expect(200);
    await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '60.00000000',
      description: 'Emissão com lastro',
    }).expect(200);

    await withdraw('40.00000000').expect(200);
    const blocked = await withdraw('0.00000001').expect(409);
    expect(blocked.body.message).toBe(
      'Lastro disponível insuficiente para a retirada',
    );

    const response = await summary().expect(200);
    expect(response.body).toEqual({
      currency: 'STBC',
      reserveBalance: '60.00000000',
      netIssuance: '60.00000000',
      availableBacking: '0.00000000',
    });
    await expectLedgerConsistent(app);
  });

  it('validates the currency parameter', async () => {
    await request(app.getHttpServer())
      .post('/reserves/a/deposits')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount: '10.00000000', description: 'Moeda inválida' })
      .expect(400);
  });
});
