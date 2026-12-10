import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { ZodError, z } from 'zod';
import { mapPgError } from '../common/errors/pg-error.util';
import {
  AdminUpdateUserDto,
  ClientUpdateUserDto,
  adminUpdateUserSchema,
  clientUpdateUserSchema,
} from './dto/update-user.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { RequestDeletionDto } from './dto/request-deletion.dto';
import { AuthRequestUser } from '../guard/jwt-auth.guard';
import {
  ACTIVE_USER_STATUS,
  DELETED_USER_STATUS,
  DISABLED_USER_STATUS,
  PENDING_DELETION_USER_STATUS,
} from '../db/schema/users.schema';
import { OutboxService } from '../outbox/outbox.service';
import {
  UpdateUserRecordInput,
  UsersRepository,
} from './repository/users.repository';

export const DELETION_GRACE_PERIOD_DAYS = 30;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly outbox: OutboxService,
  ) {}

  findAll(query: ListUsersDto) {
    return this.usersRepository.findAll(query.limit, query.offset);
  }

  async findOne(actor: AuthRequestUser, id: string) {
    if (actor.role !== 'admin' && actor.id !== id) {
      // Do not reveal whether another user's id exists.
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }

    const user = await this.usersRepository.findById(id);
    if (!user) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }
    return user;
  }

  async findMe(actor: AuthRequestUser) {
    const user = await this.usersRepository.findById(actor.id);
    if (!user) {
      throw new NotFoundException(`Usuário ${actor.id} não encontrado`);
    }
    return user;
  }

  async update(actor: AuthRequestUser, targetId: string, data: unknown) {
    if (actor.role === 'admin') {
      return this.updateAsAdmin(actor, targetId, data);
    }
    return this.updateAsClient(actor, targetId, data);
  }

  private async updateAsClient(
    actor: AuthRequestUser,
    targetId: string,
    data: unknown,
  ) {
    if (actor.id !== targetId) {
      throw new NotFoundException(`Usuário ${targetId} não encontrado`);
    }

    const parsed = clientUpdateUserSchema.safeParse(data);
    if (!parsed.success) {
      throw this.validationError(parsed.error);
    }
    const dto: ClientUpdateUserDto = parsed.data;

    const target = await this.usersRepository.findByIdWithHash(targetId);
    if (!target) {
      throw new NotFoundException(`Usuário ${targetId} não encontrado`);
    }

    const passwordMatches = await bcrypt.compare(
      dto.currentPassword,
      target.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Senha atual inválida');
    }

    const payload: UpdateUserRecordInput = {};
    if (dto.email !== undefined) {
      payload.email = dto.email;
    }
    if (dto.password !== undefined) {
      payload.passwordHash = await bcrypt.hash(dto.password, 10);
      // Revokes every token issued before this instant (checked by
      // JwtAuthGuard against the token's `iat`).
      payload.passwordChangedAt = new Date();
    }

    try {
      const updated = await this.usersRepository.update(targetId, payload);
      if (!updated) {
        throw new NotFoundException(`Usuário ${targetId} não encontrado`);
      }
      return updated;
    } catch (err: unknown) {
      mapPgError(err, 'email');
    }
  }

  private async updateAsAdmin(
    actor: AuthRequestUser,
    targetId: string,
    data: unknown,
  ) {
    const parsed = adminUpdateUserSchema.safeParse(data);
    if (!parsed.success) {
      throw this.validationError(parsed.error);
    }
    const dto: AdminUpdateUserDto = parsed.data;

    if (actor.id === targetId) {
      throw new BadRequestException(
        'Administrador não pode alterar o próprio status',
      );
    }

    const target = await this.usersRepository.findById(targetId);
    if (!target) {
      throw new NotFoundException(`Usuário ${targetId} não encontrado`);
    }

    if (target.status === DELETED_USER_STATUS) {
      throw new ConflictException('Usuário removido não pode ser alterado');
    }

    if (target.status === PENDING_DELETION_USER_STATUS) {
      if (dto.status !== ACTIVE_USER_STATUS) {
        throw new ConflictException(
          'Usuário agendado para exclusão só pode ser reativado',
        );
      }
      const reactivated = await this.usersRepository.reactivate(targetId);
      if (!reactivated) {
        throw new NotFoundException(`Usuário ${targetId} não encontrado`);
      }
      return reactivated;
    }

    const updated =
      dto.status === DISABLED_USER_STATUS
        ? await this.usersRepository.deactivate(targetId)
        : await this.usersRepository.reactivate(targetId);

    if (!updated) {
      throw new NotFoundException(`Usuário ${targetId} não encontrado`);
    }
    return updated;
  }

  async requestDeletion(actor: AuthRequestUser, dto: RequestDeletionDto) {
    if (actor.role === 'admin') {
      throw new ForbiddenException(
        'Administradores não podem solicitar a exclusão da própria conta',
      );
    }

    const userId = actor.id;
    const target = await this.usersRepository.findByIdWithHash(userId);
    if (!target) {
      throw new NotFoundException(`Usuário ${userId} não encontrado`);
    }

    const passwordMatches = await bcrypt.compare(
      dto.password,
      target.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Senha inválida');
    }

    if (target.status !== ACTIVE_USER_STATUS) {
      throw new ForbiddenException(
        'A conta não está ativa e não pode solicitar exclusão',
      );
    }

    const deletionScheduledAt = new Date(
      Date.now() + DELETION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000,
    );

    return this.usersRepository.transaction(async (tx) => {
      const updated = await this.usersRepository.requestDeletionInTransaction(
        userId,
        deletionScheduledAt,
        tx,
      );
      if (!updated) {
        throw new NotFoundException(`Usuário ${userId} não encontrado`);
      }
      await this.outbox.record(
        {
          eventType: 'user.deletion_requested',
          aggregateType: 'user',
          aggregateId: userId,
          dedupeKey: `user-deletion-${userId}-${deletionScheduledAt.getTime()}`,
          payload: {
            userId,
            deletionScheduledAt: deletionScheduledAt.toISOString(),
          },
        },
        tx,
      );
      return updated;
    });
  }

  /**
   * Purges users whose 30-day grace period has elapsed. Accepts the reference
   * clock so tests can simulate a future date without waiting. Idempotent:
   * already anonymized users are no longer PENDING_DELETION.
   */
  async purgeExpiredDeletions(now: Date = new Date()) {
    const unusablePasswordHash = await bcrypt.hash(randomUUID(), 10);
    const result = await this.usersRepository.purgeExpiredDeletions(
      now,
      unusablePasswordHash,
    );
    if (result.purged.length > 0) {
      this.logger.log(`Contas anonimizadas: ${result.purged.join(', ')}`);
    }
    if (result.skipped.length > 0) {
      this.logger.warn(
        `Contas não anonimizadas por saldo remanescente: ${result.skipped.join(', ')}`,
      );
    }
    return result;
  }

  private validationError(error: ZodError): BadRequestException {
    return new BadRequestException({
      message: 'Falha na validação dos dados de entrada',
      errors: z.flattenError(error).fieldErrors,
    });
  }
}
