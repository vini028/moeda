import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './mocks/test-app';
import { MISSING_ID } from './mocks/in-memory-repositories';

const password = 'password123';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface RegisteredUser {
  id: string;
  token: string;
}

describe('Accounts (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    ({ app } = await createTestApp());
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

  describe('authentication', () => {
    const protectedRequests = [
      { method: 'post', path: '/accounts' },
      { method: 'get', path: '/accounts' },
      {
        method: 'get',
        path: '/accounts/7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60',
      },
      {
        method: 'get',
        path: '/accounts/7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60/balance',
      },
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
      expect(account.balance).toBe('0');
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

    it('returns 403 when another user tries to read the account', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');
      const accountB = await createAccount(userB.token);

      await request(app.getHttpServer())
        .get(`/accounts/${accountB.id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(403);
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

  describe('GET /accounts/:id/balance', () => {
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
        balance: '0',
        status: 'ACTIVE',
      });
    });

    it('returns 403 when another user tries to read the balance', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');
      const accountB = await createAccount(userB.token);

      await request(app.getHttpServer())
        .get(`/accounts/${accountB.id}/balance`)
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(403);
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
});
