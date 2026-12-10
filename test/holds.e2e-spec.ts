import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { fundAccount, idempotencyKey } from './helpers/fund-account';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';

describe('Holds (e2e)', () => {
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

  async function createFundedAccount(amount = '100.00000000') {
    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        name: 'Hold User',
        email: `hold-${Math.random().toString(16).slice(2)}@example.com`,
        password,
      })
      .expect(201);
    const token = registered.body.accessToken as string;
    const userId = registered.body.user.id as string;

    const account = await request(app.getHttpServer())
      .post('/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send({ currency: 'STBC' })
      .expect(201);

    const accountId = account.body.id as string;
    await fundAccount(app, adminToken, accountId, amount);

    return { token, userId, accountId };
  }

  function createHold(
    accountId: string,
    amount: string,
    key = idempotencyKey(),
  ) {
    return request(app.getHttpServer())
      .post(`/accounts/${accountId}/holds`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', key)
      .send({ amount, description: 'Bloqueio E2E' });
  }

  function settle(
    holdId: string,
    operation: 'release' | 'capture',
    amount?: string,
  ) {
    const body: Record<string, string> = {};
    if (amount !== undefined) {
      body.amount = amount;
    }
    return request(app.getHttpServer())
      .post(`/holds/${holdId}/${operation}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idempotencyKey())
      .send(body);
  }

  it('creates a hold that locks funds and tags the journal entry with hold_id', async () => {
    const { accountId } = await createFundedAccount();

    const response = await createHold(accountId, '30.00000000').expect(200);

    expect(response.body.holdId).toBeDefined();
    expect(response.body.hold.status).toBe('ACTIVE');
    expect(response.body.account.lockedBalance).toBe('30.00000000');
    expect(response.body.account.balance).toBe('100.00000000');
    expect(response.body.availableBalance).toBe('70.00000000');
    expect(response.body.journalEntry.holdId).toBe(response.body.holdId);
    expect(response.body.journalEntry.type).toBe('hold');
    await expectLedgerConsistent(app);
  });

  it('locks exactly the amount and keeps the locked invariant across release and capture', async () => {
    const { accountId } = await createFundedAccount();
    const hold = await createHold(accountId, '30.00000000').expect(200);
    const holdId = hold.body.holdId as string;

    const release = await settle(holdId, 'release', '10.00000000').expect(200);
    expect(release.body.hold.releasedAmount).toBe('10.00000000');
    expect(release.body.hold.status).toBe('ACTIVE');
    expect(release.body.account.lockedBalance).toBe('20.00000000');
    expect(release.body.journalEntry.holdId).toBe(holdId);

    const capture = await settle(holdId, 'capture', '5.00000000').expect(200);
    expect(capture.body.hold.capturedAmount).toBe('5.00000000');
    expect(capture.body.hold.status).toBe('ACTIVE');
    expect(capture.body.account.lockedBalance).toBe('15.00000000');
    expect(capture.body.account.balance).toBe('95.00000000');
    expect(capture.body.journalEntry.holdId).toBe(holdId);

    const closed = await settle(holdId, 'release').expect(200);
    expect(closed.body.hold.status).toBe('CLOSED');
    expect(closed.body.account.lockedBalance).toBe('0.00000000');
    expect(closed.body.account.balance).toBe('95.00000000');

    await expectLedgerConsistent(app);

    const again = await settle(holdId, 'release', '1.00000000').expect(400);
    expect(again.body.message).toBe(`Hold ${holdId} já está encerrado`);
  });

  it('rejects a hold above the available balance and a zero amount', async () => {
    const { accountId } = await createFundedAccount('50.00000000');

    await createHold(accountId, '50.00000001').expect(400);

    const key = idempotencyKey();
    const zero = await createHold(accountId, '0', key).expect(400);
    expect(zero.body.message).toBe('Falha na validação dos dados de entrada');

    await createHold(accountId, '20.00000000').expect(200);
    await expectLedgerConsistent(app);
  });

  it('lists holds per account and by id', async () => {
    const { accountId } = await createFundedAccount();
    const hold = await createHold(accountId, '10.00000000').expect(200);
    const holdId = hold.body.holdId as string;

    const byId = await request(app.getHttpServer())
      .get(`/holds/${holdId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byId.body.id).toBe(holdId);

    const byAccount = await request(app.getHttpServer())
      .get(`/accounts/${accountId}/holds`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(byAccount.body).toHaveLength(1);
    expect(byAccount.body[0].id).toBe(holdId);
  });

  it('settles a hold after the account is deactivated by an admin', async () => {
    const { accountId, userId } = await createFundedAccount();
    const hold = await createHold(accountId, '30.00000000').expect(200);
    const holdId = hold.body.holdId as string;

    await request(app.getHttpServer())
      .patch(`/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DISABLED' })
      .expect(200);

    // Creating a new hold on the inactive account must still be rejected.
    await createHold(accountId, '1.00000000').expect(400);

    const release = await settle(holdId, 'release', '10.00000000').expect(200);
    expect(release.body.account.lockedBalance).toBe('20.00000000');

    const capture = await settle(holdId, 'capture', '20.00000000').expect(200);
    expect(capture.body.hold.status).toBe('CLOSED');
    expect(capture.body.account.lockedBalance).toBe('0.00000000');
    expect(capture.body.account.balance).toBe('80.00000000');

    await expectLedgerConsistent(app);
  });

  it('returns 403 for a client and 400 without Idempotency-Key', async () => {
    const { token, accountId } = await createFundedAccount();

    await request(app.getHttpServer())
      .post(`/accounts/${accountId}/holds`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount: '10.00000000', description: 'Cliente' })
      .expect(403);

    const missing = await request(app.getHttpServer())
      .post(`/accounts/${accountId}/holds`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ amount: '10.00000000', description: 'Sem chave' })
      .expect(400);
    expect(missing.body.message).toBe('Cabeçalho Idempotency-Key obrigatório');
  });
});
