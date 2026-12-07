import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { optionalEnv } from '../config/env.util';
import {
  emailSchema,
  passwordSchema,
} from '../common/validation/field-schemas';
import { ADMIN_ROLE } from '../db/schema/users.schema';
import { UsersRepository } from './repository/users.repository';

/**
 * Idempotently creates the first admin from ADMIN_EMAIL/ADMIN_PASSWORD at
 * boot. `POST /auth/register` always creates clients, so this is the only way
 * to bootstrap an administrative account.
 */
@Injectable()
export class AdminSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AdminSeedService.name);

  constructor(private readonly usersRepository: UsersRepository) {}

  async onApplicationBootstrap(): Promise<void> {
    const rawEmail = optionalEnv('ADMIN_EMAIL');
    const rawPassword = optionalEnv('ADMIN_PASSWORD');

    if (!rawEmail || !rawPassword) {
      this.logger.warn(
        'ADMIN_EMAIL/ADMIN_PASSWORD ausentes: nenhum administrador inicial foi criado.',
      );
      return;
    }

    const parsedEmail = emailSchema.safeParse(rawEmail);
    if (!parsedEmail.success) {
      throw new Error(
        `ADMIN_EMAIL inválido: ${parsedEmail.error.issues[0]?.message ?? 'valor rejeitado'}`,
      );
    }

    const parsedPassword = passwordSchema.safeParse(rawPassword);
    if (!parsedPassword.success) {
      throw new Error(
        `ADMIN_PASSWORD inválido: ${parsedPassword.error.issues[0]?.message ?? 'valor rejeitado'}`,
      );
    }

    const email = parsedEmail.data;
    const password = parsedPassword.data;
    const existing = await this.usersRepository.findByEmailWithHash(email);
    if (existing) {
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);

    try {
      await this.usersRepository.create({
        name: 'Administrador',
        email,
        passwordHash,
        role: ADMIN_ROLE,
      });
      this.logger.log(`Administrador inicial criado para ${email}.`);
    } catch (err: unknown) {
      // Another replica may have won the race; a duplicate e-mail is a no-op.
      const pgError = err as { code?: string; cause?: { code?: string } };
      if (
        pgError.code === '23505' ||
        pgError.cause?.code === '23505'
      ) {
        return;
      }
      throw err;
    }
  }
}
