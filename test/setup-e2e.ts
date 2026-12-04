// Runs before any test module is imported, so AuthModule and JwtAuthGuard
// pick up a deterministic secret. Never uses real .env values.
process.env.JWT_SECRET = process.env.JWT_SECRET ?? 'test-only-jwt-secret';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgresql://moeda_test:moeda_test@127.0.0.1:5432/moeda_test';
