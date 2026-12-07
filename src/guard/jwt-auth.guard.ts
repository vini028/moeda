import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ACTIVE_USER_STATUS,
  DISABLED_USER_STATUS,
  PENDING_DELETION_USER_STATUS,
  DELETED_USER_STATUS,
  type UserRole,
  type UserStatus,
} from '../db/schema/users.schema';
import { UsersRepository } from '../users/repository/users.repository';
import { requireEnv } from '../config/env.util';

export interface AuthUserPayload {
  sub: string;
  email: string;
  role?: UserRole;
  /** Issued-at (seconds since epoch), set by @nestjs/jwt. */
  iat?: number;
}

/** Tolerance for a token signed in the same second as a password change. */
const IAT_TOLERANCE_SECONDS = 1;

export interface AuthRequestUser {
  id: string;
  email: string;
  role: UserRole;
  status: UserStatus;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly usersRepository: UsersRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: AuthRequestUser;
    }>();
    const authHeader = request.headers['authorization'];

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException(
        'Token Bearer ausente ou mal formatado',
      );
    }

    const token = authHeader.slice(7).trim();

    let payload: AuthUserPayload;
    try {
      payload = await this.jwtService.verifyAsync<AuthUserPayload>(token, {
        secret: requireEnv('JWT_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Token inválido ou expirado');
    }

    // The token only carries identity/role as a convenience. Every request is
    // revalidated against the database so deactivated or pending-deletion
    // users lose access immediately, even with a still-valid token.
    const user = await this.usersRepository.findByIdForAuth(payload.sub);
    if (!user) {
      throw new UnauthorizedException('Usuário do token não encontrado');
    }

    // Changing the password updates password_changed_at; any token issued
    // before that instant (minus a one-second same-instant tolerance) is stale.
    if (payload.iat !== undefined) {
      const changedAtSeconds = Math.floor(
        user.passwordChangedAt.getTime() / 1000,
      );
      if (payload.iat < changedAtSeconds - IAT_TOLERANCE_SECONDS) {
        throw new UnauthorizedException('Token inválido ou expirado');
      }
    }

    if (user.status !== ACTIVE_USER_STATUS) {
      throw new ForbiddenException(this.statusMessage(user.status));
    }

    request.user = {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    };

    return true;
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
