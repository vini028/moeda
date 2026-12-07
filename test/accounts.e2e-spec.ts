import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { MISSING_ID } from './mocks/in-memory-repositories';
import { UsersRepository } from '../src/users/repository/users.repository';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface RegisteredUser {
  id: string;
  token: string;
}

describe('Accounts (e2e)', () => {
  let context: TestAppContext;
  let app: INestApplication;

  beforeEach(async () => {
    context = await createTestApp();
    app = context.app;
  });

  afterEach(async () => {
    await app.close();
  });

  async function register(
    name: string,
    email: string,
  ): Promise<RegisteredUser> {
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

  async function createAccount(
    token: string,
    currency?: string,
  ): Promise<Record<string, any>> {
    const response = await request(app.getHttpServer())
      .post('/accounts')
      .set('Authorization', `Bearer ${token}`)
      .send(currency === undefined ? {} : { currency })
      .expect(201);

    return response.body as Record<string, any>;
  }

  function adminMint(
    token: string,
    accountId: string,
    operation: 'credit' | 'debit' | 'hold' | 'release' | 'capture',
    amount: string,
    description = `Operação ${operation} E2E`,
  ) {
    return request(app.getHttpServer())
      .post(`/accounts/${accountId}/${operation}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount, description });
  }

  function expectBalancedPostings(
    postings: Array<{ amount: string; type: string }>,
    amount: string,
  ) {
    const debits = postings.filter((posting) => posting.type === 'debit');
    const credits = postings.filter((posting) => posting.type === 'credit');

    expect(debits).toHaveLength(1);
    expect(credits).toHaveLength(1);
    expect(debits[0].amount).toBe(amount);
    expect(credits[0].amount).toBe(amount);
  }

  describe('authentication', () => {
    const protectedRequests = [
      { method: 'post', path: '/accounts' },
      { method: 'get', path: '/accounts' },
      { method: 'get', path: `/accounts/${MISSING_ID}` },
      { method: 'get', path: `/accounts/${MISSING_ID}/balance` },
      { method: 'get', path: '/accounts/system/STBC/summary' },
      { method: 'post', path: `/accounts/${MISSING_ID}/credit` },
      { method: 'post', path: `/accounts/${MISSING_ID}/debit` },
      { method: 'post', path: `/accounts/${MISSING_ID}/transfer` },
      { method: 'post', path: `/accounts/${MISSING_ID}/hold` },
      { method: 'post', path: `/accounts/${MISSING_ID}/release` },
      { method: 'post', path: `/accounts/${MISSING_ID}/capture` },
    ] as const;

    it.each(protectedRequests)(
      'returns 401 for $method $path without a Bearer token',
      async ({ method, path }) => {
        await request(app.getHttpServer())[method](path).expect(401);
      },
    );

    it.each(protectedRequests)(
      'returns 401 for $method $path with an invalid token',
      async ({ method, path }) => {
        await request(app.getHttpServer())
          [method](path)
          .set('Authorization', 'Bearer not-a-valid-token')
          .expect(401);
      },
    );

    it('returns 401 for a malformed authorization header', async () => {
      await request(app.getHttpServer())
        .get('/accounts')
        .set('Authorization', 'Token abc')
        .expect(401);
    });
  });

  describe('POST /accounts', () => {
    it('creates an account bound to the authenticated user UUID', async () => {
      const user = await register('User A', 'a@example.com');

      const account = await createAccount(user.token, 'stbc');

      expect(account.id).toMatch(UUID_PATTERN);
      expect(account.userId).toBe(user.id);
      expect(account.currency).toBe('STBC');
      expect(account.balance).toBe('0.00000000');
      expect(account.status).toBe('ACTIVE');
    });

    it('uses the default currency when the body is empty', async () => {
      const user = await register('User A', 'a@example.com');

      const account = await createAccount(user.token);

      expect(account.currency).toBe('STBC');
    });

    it('ignores a userId supplied in the body (ownership comes from the token)', async () => {
      const user = await register('User A', 'a@example.com');
      const other = await register('User B', 'b@example.com');

      const response = await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'STBC', userId: other.id })
        .expect(201);

      expect(response.body.userId).toBe(user.id);
    });

    it('returns 409 when the user already has an account in that currency', async () => {
      const user = await register('User A', 'a@example.com');
      await createAccount(user.token, 'STBC');

      await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'STBC' })
        .expect(409);
    });

    it('returns 400 when the body violates the Zod schema', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'X' })
        .expect(400);
    });
  });

  describe('GET /accounts', () => {
    it('lists only the accounts of the authenticated user', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');

      await createAccount(userA.token, 'STBC');
      await createAccount(userB.token, 'STBC');

      const responseA = await request(app.getHttpServer())
        .get('/accounts')
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(200);
      const responseB = await request(app.getHttpServer())
        .get('/accounts')
        .set('Authorization', `Bearer ${userB.token}`)
        .expect(200);

      expect(responseA.body).toHaveLength(1);
      expect(responseA.body[0].userId).toBe(userA.id);
      expect(responseB.body).toHaveLength(1);
      expect(responseB.body[0].userId).toBe(userB.id);
    });

    it('returns an empty list when the user has no accounts', async () => {
      const user = await register('User A', 'a@example.com');

      const response = await request(app.getHttpServer())
        .get('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(response.body).toEqual([]);
    });
  });

  describe('GET /accounts/:id', () => {
    it('returns the account when the current user owns it', async () => {
      const user = await register('User A', 'a@example.com');
      const account = await createAccount(user.token);

      const response = await request(app.getHttpServer())
        .get(`/accounts/${account.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(response.body.id).toBe(account.id);
      expect(response.body.userId).toBe(user.id);
    });

    it('returns 404 when another user tries to read the account', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');
      const accountB = await createAccount(userB.token);

      await request(app.getHttpServer())
        .get(`/accounts/${accountB.id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(404);
    });

    it('returns 404 for an unknown account UUID', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .get(`/accounts/${MISSING_ID}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .get('/accounts/1')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(400);
    });
  });

  describe('balance projection', () => {
    it('returns the balance projection for the owner', async () => {
      const user = await register('User A', 'a@example.com');
      const account = await createAccount(user.token);

      const response = await request(app.getHttpServer())
        .get(`/accounts/${account.id}/balance`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(response.body).toEqual({
        accountId: account.id,
        userId: user.id,
        currency: 'STBC',
        balance: '0.00000000',
        lockedBalance: '0.00000000',
        availableBalance: '0.00000000',
        status: 'ACTIVE',
      });
    });

    it('returns 404 when another user tries to read the balance', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');
      const accountB = await createAccount(userB.token);

      await request(app.getHttpServer())
        .get(`/accounts/${accountB.id}/balance`)
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(404);
    });

    it('returns 404 for an unknown account UUID', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .get(`/accounts/${MISSING_ID}/balance`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .get('/accounts/1/balance')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(400);
    });
  });

  describe('authorization of administrative operations', () => {
    it.each(['credit', 'debit', 'hold', 'release', 'capture'] as const)(
      'returns 403 when a client calls %s',
      async (operation) => {
        const user = await register('User A', 'a@example.com');
        const account = await createAccount(user.token);

        await adminMint(user.token, account.id, operation, '10.00000000').expect(
          403,
        );
      },
    );

    it('returns 403 when a client reads the system summary', async () => {
      const user = await register('User A', 'a@example.com');

      await request(app.getHttpServer())
        .get('/accounts/system/STBC/summary')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(403);
    });

    it('allows an admin to mine coins into a third-party account', async () => {
      const user = await register('User A', 'a@example.com');
      const account = await createAccount(user.token);
      const admin = await loginAdmin();

      const response = await adminMint(
        admin,
        account.id,
        'credit',
        '100.00000000',
      ).expect(200);

      expect(response.body.account.balance).toBe('100.00000000');
      const adminUser = await app
        .get(UsersRepository)
        .findByEmailWithHash(adminEmail);
      expect(response.body.journalEntry.createdBy).toBe(adminUser?.id);
    });

    it('returns the system summary to an admin', async () => {
      const user = await register('User A', 'a@example.com');
      const account = await createAccount(user.token);
      const admin = await loginAdmin();

      await adminMint(admin, account.id, 'credit', '100.00000000').expect(200);

      const response = await request(app.getHttpServer())
        .get('/accounts/system/STBC/summary')
        .set('Authorization', `Bearer ${admin}`)
        .expect(200);

      expect(response.body).toEqual({
        currency: 'STBC',
        systemBalance: '-100.00000000',
        netIssuance: '100.00000000',
      });
    });
  });

  describe('ledger, hold/release/capture and double entry', () => {
    async function setupOwnedAccount(email = 'ledger@example.com') {
      const user = await register('Ledger User', email);
      const account = await createAccount(user.token);
      const admin = await loginAdmin();
      return { user, account, admin };
    }

    it('credit posts a balanced system debit / user credit entry', async () => {
      const { account, admin } = await setupOwnedAccount();

      const response = await adminMint(
        admin,
        account.id,
        'credit',
        '100.00000000',
        'Crédito E2E',
      ).expect(200);

      expect(response.body.account.balance).toBe('100.00000000');
      expect(response.body.availableBalance).toBe('100.00000000');
      expect(response.body.journalEntry.type).toBe('credit');
      expect(response.body.postings).toHaveLength(2);
      expectBalancedPostings(response.body.postings, '100.00000000');
      await expectLedgerConsistent(app);
    });

    it('requires a meaningful description for credit', async () => {
      const { account, admin } = await setupOwnedAccount();

      await request(app.getHttpServer())
        .post(`/accounts/${account.id}/credit`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ amount: '10.00000000' })
        .expect(400);

      await request(app.getHttpServer())
        .post(`/accounts/${account.id}/credit`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ amount: '10.00000000', description: 'ab' })
        .expect(400);
    });

    it('debit posts a balanced user debit / system credit entry and blocks overdraft', async () => {
      const { account, admin } = await setupOwnedAccount();

      await adminMint(admin, account.id, 'credit', '100.00000000').expect(200);

      const response = await adminMint(
        admin,
        account.id,
        'debit',
        '25.00000000',
        'Débito E2E',
      ).expect(200);

      expect(response.body.account.balance).toBe('75.00000000');
      expect(response.body.availableBalance).toBe('75.00000000');
      expect(response.body.journalEntry.type).toBe('debit');
      expectBalancedPostings(response.body.postings, '25.00000000');

      await adminMint(
        admin,
        account.id,
        'debit',
        '75.00000001',
        'Débito acima do saldo',
      ).expect(400);
      await expectLedgerConsistent(app);
    });

    it('lets an owner transfer to another user with a balanced pair', async () => {
      const userA = await register('Transfer A', 'transfer-a@example.com');
      const userB = await register('Transfer B', 'transfer-b@example.com');
      const accountA = await createAccount(userA.token);
      const accountB = await createAccount(userB.token);
      const admin = await loginAdmin();

      await adminMint(admin, accountA.id, 'credit', '100.00000000').expect(200);

      const response = await request(app.getHttpServer())
        .post(`/accounts/${accountA.id}/transfer`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({
          targetAccountId: accountB.id,
          amount: '40.00000000',
          description: 'Transferência E2E',
        })
        .expect(200);

      expect(response.body.sourceAccount.balance).toBe('60.00000000');
      expect(response.body.targetAccount.balance).toBe('40.00000000');
      expect(response.body.journalEntry.type).toBe('transfer');
      expectBalancedPostings(response.body.postings, '40.00000000');
      await expectLedgerConsistent(app);
    });

    it('returns 404 when a client transfers from an account they do not own', async () => {
      const userA = await register('Owner A', 'owner-a@example.com');
      const userB = await register('Owner B', 'owner-b@example.com');
      const accountA = await createAccount(userA.token);
      const accountB = await createAccount(userB.token);
      const admin = await loginAdmin();
      await adminMint(admin, accountB.id, 'credit', '50.00000000').expect(200);

      await request(app.getHttpServer())
        .post(`/accounts/${accountB.id}/transfer`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ targetAccountId: accountA.id, amount: '10.00000000' })
        .expect(404);
    });

    it('hold, release and capture update lockedBalance with balanced ledger entries', async () => {
      const { user, account, admin } = await setupOwnedAccount(
        'escrow@example.com',
      );

      await adminMint(admin, account.id, 'credit', '100.00000000').expect(200);

      const hold = await adminMint(
        admin,
        account.id,
        'hold',
        '30.00000000',
      ).expect(200);

      expect(hold.body.account.balance).toBe('100.00000000');
      expect(hold.body.account.lockedBalance).toBe('30.00000000');
      expect(hold.body.availableBalance).toBe('70.00000000');
      expect(hold.body.journalEntry.type).toBe('hold');
      expectBalancedPostings(hold.body.postings, '30.00000000');

      const release = await adminMint(
        admin,
        account.id,
        'release',
        '10.00000000',
      ).expect(200);

      expect(release.body.account.balance).toBe('100.00000000');
      expect(release.body.account.lockedBalance).toBe('20.00000000');
      expect(release.body.availableBalance).toBe('80.00000000');
      expect(release.body.journalEntry.type).toBe('release');
      expectBalancedPostings(release.body.postings, '10.00000000');

      const capture = await adminMint(
        admin,
        account.id,
        'capture',
        '5.00000000',
      ).expect(200);

      expect(capture.body.account.balance).toBe('95.00000000');
      expect(capture.body.account.lockedBalance).toBe('15.00000000');
      expect(capture.body.availableBalance).toBe('80.00000000');
      expect(capture.body.journalEntry.type).toBe('capture');
      expectBalancedPostings(capture.body.postings, '5.00000000');

      const balance = await request(app.getHttpServer())
        .get(`/accounts/${account.id}/balance`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(balance.body.balance).toBe('95.00000000');
      expect(balance.body.lockedBalance).toBe('15.00000000');
      expect(balance.body.availableBalance).toBe('80.00000000');
      await expectLedgerConsistent(app);
    });

    it('rejects hold/release/capture above the available or locked balance', async () => {
      const { account, admin } = await setupOwnedAccount('limits@example.com');

      await adminMint(admin, account.id, 'credit', '50.00000000').expect(200);

      await adminMint(
        admin,
        account.id,
        'hold',
        '50.00000001',
        'Bloqueio acima do saldo',
      ).expect(400);

      await adminMint(admin, account.id, 'hold', '20.00000000').expect(200);

      await adminMint(
        admin,
        account.id,
        'release',
        '20.00000001',
        'Liberação acima do bloqueado',
      ).expect(400);

      await adminMint(
        admin,
        account.id,
        'capture',
        '20.00000001',
        'Captura acima do bloqueado',
      ).expect(400);

      await adminMint(admin, account.id, 'hold', '0', 'Bloqueio zero').expect(
        400,
      );
    });
  });
});
