import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './mocks/test-app';

const email = 'john@example.com';
const password = 'password123';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  let usersRepository: Awaited<ReturnType<typeof createTestApp>>['usersRepository'];

  beforeEach(async () => {
    const context = await createTestApp();
    app = context.app;
    usersRepository = context.usersRepository;
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /auth/register', () => {
    it('creates a user and returns an accessToken without passwordHash', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'John Doe', email, password })
        .expect(201);

      expect(response.body.accessToken).toEqual(expect.any(String));
      expect(response.body.accessToken.length).toBeGreaterThan(0);
      expect(response.body.user).toMatchObject({
        name: 'John Doe',
        email,
      });
      expect(response.body.user.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(response.body.user).not.toHaveProperty('passwordHash');
      expect(response.body.user).not.toHaveProperty('password');

      const stored = usersRepository.users[0];
      if (stored) {
        expect(stored.passwordHash).not.toBe(password);
        expect(stored.passwordHash.startsWith('$2b$')).toBe(true);
      }
    });

    it('normalizes the e-mail to lowercase', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'John Doe', email: 'John@Example.COM', password })
        .expect(201);

      expect(response.body.user.email).toBe('john@example.com');
    });

    it('returns 409 when the e-mail is already registered', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'John Doe', email, password })
        .expect(201);

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'Jane Doe', email, password })
        .expect(409);
    });

    it('returns 400 for an invalid payload (ZodValidationPipe)', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'J', email: 'not-an-email', password: 'short' })
        .expect(400);

      expect(response.body.message).toBe(
        'Falha na validação dos dados de entrada',
      );
      expect(response.body.errors).toBeDefined();
    });

    it('returns 400 when required fields are missing', async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({})
        .expect(400);
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ name: 'John Doe', email, password })
        .expect(201);
    });

    it('returns an accessToken and a public user without passwordHash', async () => {
      const response = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password })
        .expect(200);

      expect(response.body.accessToken).toEqual(expect.any(String));
      expect(response.body.user).toMatchObject({ name: 'John Doe', email });
      expect(response.body.user).not.toHaveProperty('passwordHash');
    });

    it('returns 401 for a wrong password', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: 'wrongpassword' })
        .expect(401);
    });

    it('returns 401 for a non-existent e-mail', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'ghost@example.com', password })
        .expect(401);
    });

    it('returns 400 for an invalid payload', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'not-an-email', password: '' })
        .expect(400);
    });

    it('issues a token that authenticates protected routes', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password })
        .expect(200);

      await request(app.getHttpServer())
        .get('/accounts')
        .set('Authorization', `Bearer ${login.body.accessToken}`)
        .expect(200);
    });
  });
});
