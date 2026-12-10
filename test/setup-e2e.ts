// Runs before any test module is imported, so AuthModule and JwtAuthGuard
// pick up a deterministic secret. Never uses real .env values.
process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'test-only-jwt-secret';
// Deterministic first admin seeded on every test app boot.
process.env.ADMIN_EMAIL = 'admin@moeda.test';
process.env.ADMIN_PASSWORD = 'admin-password-123';
// Port 5433 by default: the disposable E2E container must not collide with a
// PostgreSQL instance already listening on the host's 5432 (a native install,
// for example), which would make the tests hit the wrong server.
process.env.QUEUES_DRIVER =
  process.env.E2E_USE_REAL_REDIS === 'true' ? 'bullmq' : 'memory';
process.env.GATEWAY_MODE = 'fake';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://moeda_test:moeda_test@127.0.0.1:5433/moeda_test';
