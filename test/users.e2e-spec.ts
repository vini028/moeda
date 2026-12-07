import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TestAppContext } from './mocks/test-app';
import { MISSING_ID } from './mocks/in-memory-repositories';
import { UsersService } from '../src/users/users.service';
import { UsersRepository } from '../src/users/repository/users.repository';
import { AccountsRepository } from '../src/accounts/repository/accounts.repository';
import { expectLedgerConsistent } from './helpers/ledger-consistency';

const password = 'password123';
const adminEmail = 'admin@moeda.test';
const adminPassword = 'admin-password-123';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Users (e2e)', () => {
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
    name = 'Test User',
    email = 'test@example.com',
  ): Promise<{ id: string; token: string; body: Record<string, any> }> {
    const response = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ name, email, password })
      .expect(201);

    return {
      id: response.body.user.id as string,
      token: response.body.accessToken as string,
      body: response.body.user as Record<string, any>,
    };
  }

  async function login(email: string, secret = password): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: secret })
      .expect(200);

    return response.body.accessToken as string;
  }

  function loginAdmin(): Promise<string> {
    return login(adminEmail, adminPassword);
  }

  describe('registration and roles', () => {
    it('registers every public user as an ACTIVE client', async () => {
      const created = await register();

      expect(created.id).toMatch(UUID_PATTERN);
      expect(created.body).toMatchObject({
        name: 'Test User',
        email: 'test@example.com',
        role: 'client',
        status: 'ACTIVE',
      });
      expect(created.body).not.toHaveProperty('passwordHash');
    });

    it('ignores a role supplied to /auth/register', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'Sneaky', email: 'sneaky@example.com', password, role: 'admin' })
        .expect(201);

      expect(response.body.user.role).toBe('client');
    });

    it('seeds an idempotent admin from ADMIN_EMAIL/ADMIN_PASSWORD', async () => {
      const first = await loginAdmin();
      expect(typeof first).toBe('string');

      const admins = (await app.get(UsersRepository).findAll(100, 0)).filter(
        (user) => user.role === 'admin',
      );
      expect(admins).toHaveLength(1);
      expect(admins[0].email).toBe(adminEmail);
    });
  });

  describe('authorization', () => {
    it('returns 401 for /users without a token', async () => {
      await request(app.getHttpServer()).get('/users').expect(401);
    });

    it('returns 403 when a client lists users', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .get('/users')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(403);
    });

    it('lets an admin list users with pagination defaults', async () => {
      await register('User A', 'a@example.com');
      const token = await loginAdmin();

      const response = await request(app.getHttpServer())
        .get('/users')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.length).toBeGreaterThanOrEqual(2);
      for (const user of response.body) {
        expect(user).not.toHaveProperty('passwordHash');
        expect(['admin', 'client']).toContain(user.role);
      }
    });

    it('enforces the pagination schema', async () => {
      const token = await loginAdmin();

      await request(app.getHttpServer())
        .get('/users?limit=101')
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
    });
  });

  describe('GET /users/me', () => {
    it('returns the authenticated user without passwordHash', async () => {
      const user = await register();

      const response = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(response.body).toMatchObject({
        id: user.id,
        email: 'test@example.com',
        role: 'client',
      });
      expect(response.body).not.toHaveProperty('passwordHash');
    });
  });

  describe('GET /users/:id', () => {
    it('lets a client read their own record', async () => {
      const user = await register();

      const response = await request(app.getHttpServer())
        .get(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .expect(200);

      expect(response.body.id).toBe(user.id);
    });

    it('hides another user from a client with 404', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');

      await request(app.getHttpServer())
        .get(`/users/${userB.id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .expect(404);
    });

    it('lets an admin read any user', async () => {
      const user = await register();
      const token = await loginAdmin();

      const response = await request(app.getHttpServer())
        .get(`/users/${user.id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(response.body.id).toBe(user.id);
    });

    it('returns 404 for an unknown UUID', async () => {
      const token = await loginAdmin();

      await request(app.getHttpServer())
        .get(`/users/${MISSING_ID}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .get('/users/1')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(400);
    });
  });

  describe('PATCH /users/:id as client', () => {
    it('updates the e-mail after confirming the current password', async () => {
      const user = await register();

      const response = await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ email: 'changed@example.com', currentPassword: password })
        .expect(200);

      expect(response.body.email).toBe('changed@example.com');
      expect(response.body).not.toHaveProperty('passwordHash');

      await login('changed@example.com');
    });

    it('updates the password after confirming the current password', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password: 'newpassword123', currentPassword: password })
        .expect(200);

      await login('test@example.com', 'newpassword123');
    });

    it('returns 401 for a wrong current password', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ email: 'changed@example.com', currentPassword: 'wrong-password' })
        .expect(401);
    });

    it('returns 400 when currentPassword is missing', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ email: 'changed@example.com' })
        .expect(400);
    });

    it('rejects fields that only an admin may change', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${user.token}`)
        .send({ name: 'Renamed', currentPassword: password })
        .expect(400);
    });

    it('hides another user with 404', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');

      await request(app.getHttpServer())
        .patch(`/users/${userB.id}`)
        .set('Authorization', `Bearer ${userA.token}`)
        .send({ email: 'hijack@example.com', currentPassword: password })
        .expect(404);
    });

    it('returns 409 when the e-mail is already in use', async () => {
      const userA = await register('User A', 'a@example.com');
      const userB = await register('User B', 'b@example.com');

      await request(app.getHttpServer())
        .patch(`/users/${userB.id}`)
        .set('Authorization', `Bearer ${userB.token}`)
        .send({ email: userA.body.email, currentPassword: password })
        .expect(409);
    });
  });

  describe('PATCH /users/:id as admin', () => {
    it('disables a user and immediately revokes their token and login', async () => {
      const user = await register();
      const admin = await loginAdmin();

      const response = await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'DISABLED' })
        .expect(200);

      expect(response.body.status).toBe('DISABLED');

      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'test@example.com', password })
        .expect(403);

      await expectLedgerConsistent(app);
    });

    it('reactivates a disabled user', async () => {
      const user = await register();
      const admin = await loginAdmin();

      await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'DISABLED' })
        .expect(200);

      const response = await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'ACTIVE' })
        .expect(200);

      expect(response.body.status).toBe('ACTIVE');
      await login('test@example.com');
    });

    it('refuses to let an admin change their own status', async () => {
      const admin = await loginAdmin();
      const me = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${admin}`)
        .expect(200);

      await request(app.getHttpServer())
        .patch(`/users/${me.body.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'DISABLED' })
        .expect(400);
    });

    it.each(['PENDING_DELETION', 'DELETED', 'active'])(
      'returns 400 for status %p',
      async (status) => {
        const user = await register();
        const admin = await loginAdmin();

        await request(app.getHttpServer())
          .patch(`/users/${user.id}`)
          .set('Authorization', `Bearer ${admin}`)
          .send({ status })
          .expect(400);
      },
    );

    it('returns 404 for an unknown UUID', async () => {
      const admin = await loginAdmin();

      await request(app.getHttpServer())
        .patch(`/users/${MISSING_ID}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'DISABLED' })
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      const admin = await loginAdmin();

      await request(app.getHttpServer())
        .patch('/users/1')
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'DISABLED' })
        .expect(400);
    });
  });

  describe('POST /users/me/deletion', () => {
    it('schedules deletion, revokes access and deactivates accounts', async () => {
      const user = await register();
      await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'STBC' })
        .expect(201);

      const response = await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(200);

      expect(response.body.status).toBe('PENDING_DELETION');

      const stored = await app
        .get(UsersRepository)
        .findByIdWithHash(user.id);
      expect(stored?.deletionScheduledAt).toBeInstanceOf(Date);
      const accounts = await app
        .get(AccountsRepository)
        .findByUserId(user.id);
      expect(accounts.length).toBeGreaterThan(0);
      expect(accounts.every((account) => account.status === 'INACTIVE')).toBe(
        true,
      );

      await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${user.token}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'test@example.com', password })
        .expect(403);

      await expectLedgerConsistent(app);
    });

    it('returns 409 when the user still holds a balance', async () => {
      const user = await register();
      const admin = await loginAdmin();

      const account = await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'STBC' })
        .expect(201);

      await request(app.getHttpServer())
        .post(`/accounts/${account.body.id}/credit`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ amount: '10.00000000', description: 'Crédito antes da exclusão' })
        .expect(200);

      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(409);
    });

    it('returns 401 for a wrong password', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password: 'wrong-password' })
        .expect(401);
    });

    it('lets an admin reactivate a pending-deletion user and their accounts', async () => {
      const user = await register();
      await request(app.getHttpServer())
        .post('/accounts')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ currency: 'STBC' })
        .expect(201);

      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(200);

      const admin = await loginAdmin();
      const response = await request(app.getHttpServer())
        .patch(`/users/${user.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .send({ status: 'ACTIVE' })
        .expect(200);

      expect(response.body.status).toBe('ACTIVE');
      const accounts = await app
        .get(AccountsRepository)
        .findByUserId(user.id);
      expect(accounts.length).toBeGreaterThan(0);
      expect(accounts.every((account) => account.status === 'ACTIVE')).toBe(
        true,
      );
      await login('test@example.com');
    });

    it('refuses to schedule deletion twice', async () => {
      const user = await register();

      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(200);

      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(403);
    });

    it('no longer exposes a hard DELETE route', async () => {
      const user = await register();
      const admin = await loginAdmin();

      await request(app.getHttpServer())
        .delete(`/users/${user.id}`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(404);
    });
  });

  describe('purge of expired deletions', () => {
    it('anonymizes a pending user without ever deleting the row', async () => {
      const user = await register();
      await request(app.getHttpServer())
        .post('/users/me/deletion')
        .set('Authorization', `Bearer ${user.token}`)
        .send({ password })
        .expect(200);

      const usersService = app.get(UsersService);
      const result = await usersService.purgeExpiredDeletions(
        new Date(Date.now() + 31 * 24 * 60 * 60 * 1000),
      );

      expect(result.purged).toContain(user.id);

      const anonymized = await app
        .get(UsersRepository)
        .findByIdWithHash(user.id);
      expect(anonymized).not.toBeNull();
      expect(anonymized?.status).toBe('DELETED');
      expect(anonymized?.name).toBe('Usuário removido');
      expect(anonymized?.email).toBe(`deleted+${user.id}@moeda.invalid`);
      expect(anonymized?.deletedAt).toBeInstanceOf(Date);

      await expectLedgerConsistent(app);
    });
  });
});
