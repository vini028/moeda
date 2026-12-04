import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './mocks/test-app';
import { MISSING_ID } from './mocks/in-memory-repositories';

const password = 'password123';
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('Users (e2e)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    ({ app } = await createTestApp());
  });

  afterEach(async () => {
    await app.close();
  });

  async function createUser(
    name = 'Test User',
    email = 'test@example.com',
  ): Promise<Record<string, any>> {
    const response = await request(app.getHttpServer())
      .post('/users')
      .send({ name, email, password })
      .expect(201);

    return response.body as Record<string, any>;
  }

  describe('POST /users', () => {
    it('creates a user with a UUID and never exposes passwordHash', async () => {
      const created = await createUser();

      expect(created.id).toMatch(UUID_PATTERN);
      expect(created).toMatchObject({ name: 'Test User', email: 'test@example.com' });
      expect(created).not.toHaveProperty('passwordHash');
      expect(created).not.toHaveProperty('password');
    });

    it('returns 409 for a duplicated e-mail', async () => {
      await createUser();

      await request(app.getHttpServer())
        .post('/users')
        .send({ name: 'Other User', email: 'test@example.com', password })
        .expect(409);
    });

    it('returns 400 for an invalid payload (ZodValidationPipe)', async () => {
      await request(app.getHttpServer())
        .post('/users')
        .send({ name: 'T', email: 'invalid', password: '123' })
        .expect(400);
    });
  });

  describe('GET /users', () => {
    it('lists users without passwordHash', async () => {
      await createUser('User A', 'a@example.com');
      await createUser('User B', 'b@example.com');

      const response = await request(app.getHttpServer())
        .get('/users')
        .expect(200);

      expect(response.body).toHaveLength(2);
      for (const user of response.body) {
        expect(user.id).toMatch(UUID_PATTERN);
        expect(user).not.toHaveProperty('passwordHash');
      }
    });
  });

  describe('GET /users/:id', () => {
    it('returns a user by UUID without passwordHash', async () => {
      const created = await createUser();

      const response = await request(app.getHttpServer())
        .get(`/users/${created.id}`)
        .expect(200);

      expect(response.body.id).toBe(created.id);
      expect(response.body).not.toHaveProperty('passwordHash');
    });

    it('returns 404 for an unknown UUID', async () => {
      await request(app.getHttpServer())
        .get(`/users/${MISSING_ID}`)
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      await request(app.getHttpServer()).get('/users/1').expect(400);
    });
  });

  describe('PATCH /users/:id', () => {
    it('updates a user and never exposes passwordHash', async () => {
      const created = await createUser();

      const response = await request(app.getHttpServer())
        .patch(`/users/${created.id}`)
        .send({ name: 'Updated User' })
        .expect(200);

      expect(response.body.name).toBe('Updated User');
      expect(response.body.id).toBe(created.id);
      expect(response.body).not.toHaveProperty('passwordHash');
    });

    it('hashes a new password without returning it', async () => {
      const created = await createUser();

      const response = await request(app.getHttpServer())
        .patch(`/users/${created.id}`)
        .send({ password: 'newpassword123' })
        .expect(200);

      expect(response.body).not.toHaveProperty('passwordHash');
      expect(response.body).not.toHaveProperty('password');
    });

    it('returns 400 for an empty body', async () => {
      const created = await createUser();

      await request(app.getHttpServer())
        .patch(`/users/${created.id}`)
        .send({})
        .expect(400);
    });

    it('returns 400 for a non-UUID :id', async () => {
      await request(app.getHttpServer())
        .patch('/users/1')
        .send({ name: 'Updated' })
        .expect(400);
    });

    it('returns 404 for an unknown UUID', async () => {
      await request(app.getHttpServer())
        .patch(`/users/${MISSING_ID}`)
        .send({ name: 'Updated' })
        .expect(404);
    });

    it('returns 409 when updating to an e-mail already in use', async () => {
      await createUser('User A', 'a@example.com');
      const second = await createUser('User B', 'b@example.com');

      await request(app.getHttpServer())
        .patch(`/users/${second.id}`)
        .send({ email: 'a@example.com' })
        .expect(409);
    });
  });

  describe('DELETE /users/:id', () => {
    it('deletes a user and returns the deleted UUID', async () => {
      const created = await createUser();

      const response = await request(app.getHttpServer())
        .delete(`/users/${created.id}`)
        .expect(200);

      expect(response.body).toEqual({ deleted: true, id: created.id });

      await request(app.getHttpServer())
        .get(`/users/${created.id}`)
        .expect(404);
    });

    it('returns 404 for an unknown UUID', async () => {
      await request(app.getHttpServer())
        .delete(`/users/${MISSING_ID}`)
        .expect(404);
    });

    it('returns 400 for a non-UUID :id', async () => {
      await request(app.getHttpServer()).delete('/users/1').expect(400);
    });
  });
});
