import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import {
  CLIENT_ROLE,
  DELETED_USER_STATUS,
  DISABLED_USER_STATUS,
  PENDING_DELETION_USER_STATUS,
  ACTIVE_USER_STATUS,
  type UserStatus,
} from '../db/schema/users.schema';
import { mapPgError } from '../common/errors/pg-error.util';
import { UsersRepository } from '../users/repository/users.repository';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

/**
 * A valid bcrypt hash used only to spend the same amount of time when the
 * e-mail does not exist, preventing user enumeration through response timing.
 */
const DUMMY_PASSWORD_HASH =
  '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly jwtService: JwtService,
  ) {}

  async register(data: RegisterDto) {
    const passwordHash = await bcrypt.hash(data.password, 10);

    try {
      const created = await this.usersRepository.create({
        name: data.name,
        email: data.email,
        passwordHash,
        role: CLIENT_ROLE,
      });

      const accessToken = await this.signToken(
        created.id,
        created.email,
        created.role,
      );
      return { user: created, accessToken };
    } catch (err: unknown) {
      mapPgError(err, 'email');
    }
  }

  async login(data: LoginDto) {
    const user = await this.usersRepository.findByEmailWithHash(data.email);

    if (!user) {
      // Same work as a real compare, so timing does not reveal the e-mail.
      await bcrypt.compare(data.password, DUMMY_PASSWORD_HASH);
      throw new UnauthorizedException('Credenciais inválidas');
    }

    const isValid = await bcrypt.compare(data.password, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    if (user.status !== ACTIVE_USER_STATUS) {
      throw new ForbiddenException(this.statusMessage(user.status));
    }

    const accessToken = await this.signToken(
      user.id,
      user.email,
      user.role,
    );
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        createdAt: user.createdAt,
      },
      accessToken,
    };
  }

  async assertAdmin(userId: string): Promise<void> {
    const user = await this.usersRepository.findById(userId);

    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado');
    }

    if (user.status && user.status !== 'ACTIVE') {
      throw new ForbiddenException('Usuário inativo');
    }

    if (user.role !== 'admin') {
      throw new ForbiddenException('Acesso restrito a administradores');
    }
  }

  private signToken(userId: string, email: string, role: string) {
    // `role` is a convenience only; JwtAuthGuard always reloads the user.
    return this.jwtService.signAsync({ sub: userId, email, role });
  }

  private statusMessage(status: UserStatus): string {
    switch (status) {
      case DISABLED_USER_STATUS:
        return 'Conta desativada. Entre em contato com o administrador.';
      case PENDING_DELETION_USER_STATUS:
        return 'Conta agendada para exclusão. Reative a conta para continuar.';
      case DELETED_USER_STATUS:
        return 'Conta removida.';
      default:
        return 'Conta inativa.';
    }
  }
}
