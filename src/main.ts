import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';

async function bootstrap() {
  // Run Drizzle migrations before starting the server
  const db = drizzle({
    connection: process.env.DATABASE_URL!,
  });
  await migrate(db, { migrationsFolder: './drizzle' });

  const app = await NestFactory.create(AppModule);
  await app.listen(process.env.PORT ?? 3030);
}
void bootstrap();
