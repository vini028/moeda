import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AccountsRepository } from '../src/accounts/repository/accounts.repository';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { fundAccount, idempotencyKey, issuance } from './helpers/fund-account';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';

describe('Emissão / queima (e2e)', () => {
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
        name: 'Issuance User',
        email: `issuance-${Math.random().toString(16).slice(2)}@example.com`,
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

  it('mints and burns against the account currency, ignoring any currency in the body', async () => {
    const { token, accountId } = await createAccount();

    await fundAccount(app, adminToken, accountId, '100.00000000');

    await request(app.getHttpServer())
      .post('/reserves/STBC/deposits')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Idempotency-Key', idempotencyKey())
      .send({ amount: '100.00000000', description: 'Lastro extra' })
      .expect(200);

    const mint = await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '20.00000000',
      description: 'Emissão extra',
      currency: 'USDX',
    }).expect(200);
    expect(mint.body.account.currency).toBe('STBC');
    expect(mint.body.journalEntry.type).toBe('mint');

    const burn = await issuance(app, adminToken, 'burn', {
      accountId,
      amount: '50.00000000',
      description: 'Queima',
      currency: 'USDX',
    }).expect(200);
    expect(burn.body.account.currency).toBe('STBC');
    expect(burn.body.account.balance).toBe('70.00000000');

    const balance = await request(app.getHttpServer())
      .get(`/accounts/${accountId}/balance`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(balance.body.balance).toBe('70.00000000');

    await expectLedgerConsistent(app);
  });

  it('burns only up to the available balance', async () => {
    const { accountId } = await createAccount();
    await fundAccount(app, adminToken, accountId, '40.00000000');

    const tooMuch = await issuance(app, adminToken, 'burn', {
      accountId,
      amount: '40.00000001',
      description: 'Queima acima do saldo',
    }).expect(400);
    expect(tooMuch.body.message).toBe(
      'Saldo disponível insuficiente para a queima',
    );

    await issuance(app, adminToken, 'burn', {
      accountId,
      amount: '40.00000000',
      description: 'Queima total',
    }).expect(200);

    await expectLedgerConsistent(app);
  });

  it('rejects non-positive amounts and non-user accounts', async () => {
    const { accountId } = await createAccount();
    await fundAccount(app, adminToken, accountId, '10.00000000');

    const zero = await issuance(app, adminToken, 'mint', {
      accountId,
      amount: '0.00000000',
      description: 'Zero',
    }).expect(400);
    expect(zero.body.message).toBe('Falha na validação dos dados de entrada');

    const system = await app
      .get(AccountsRepository)
      .findInternalAccount('SYSTEM', 'STBC');
    expect(system).not.toBeNull();

    const internal = await issuance(app, adminToken, 'mint', {
      accountId: system!.id,
      amount: '1.00000000',
      description: 'Conta interna',
    }).expect(400);
    expect(internal.body.message).toBe(
      `Conta ${system!.id} não é uma conta de usuário`,
    );
  });

  it('returns 404 for an unknown account', async () => {
    const missing = '123e4567-e89b-12d3-a456-426614174000';

    await issuance(app, adminToken, 'mint', {
      accountId: missing,
      amount: '1.00000000',
      description: 'Conta inexistente',
    }).expect(404);
  });

  it('returns 403 for a client', async () => {
    const { token, accountId } = await createAccount();

    await issuance(app, token, 'mint', {
      accountId,
      amount: '1.00000000',
      description: 'Cliente',
    }).expect(403);
  });
});
