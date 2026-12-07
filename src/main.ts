import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { requireEnv } from './config/env.util';

async function bootstrap() {
  const databaseUrl = requireEnv('DATABASE_URL');
  requireEnv('JWT_SECRET');

  // Run Drizzle migrations before starting the server. Learning environment:
  // the database is recreated from scratch and migrations are applied on boot.
  const db = drizzle({ connection: databaseUrl });
  await migrate(db, { migrationsFolder: './drizzle' });

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(helmet());
  // Behind the project's nginx reverse proxy: trust the first hop so
  // X-Forwarded-For carries the real client IP for rate limiting.
  app.set('trust proxy', 1);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3030);
}
void bootstrap();
