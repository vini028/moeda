import {
  BadRequestException,
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export type PgErrorContext = 'email' | 'account' | 'generic';

interface PgLikeError {
  code?: string;
  message?: string;
  detail?: string;
  constraint?: string;
  cause?: PgLikeError;
}

const logger = new Logger('PgErrorMapper');

/**
 * Extracts the PostgreSQL error (the driver may wrap it in `cause`).
 */
export function extractPgError(error: unknown): PgLikeError | null {
  if (!error || typeof error !== 'object') {
    return null;
  }

  const candidate = error as PgLikeError;
  if (candidate.code) {
    return candidate;
  }
  if (candidate.cause && typeof candidate.cause === 'object') {
    return candidate.cause.code ? candidate.cause : null;
  }
  return null;
}

/**
 * Translates known PostgreSQL SQLSTATE codes into Nest HTTP exceptions with
 * user-facing Portuguese messages. Unknown errors are rethrown untouched so the
 * global filter still reports a 500 instead of hiding a real bug.
 */
export function mapPgError(
  error: unknown,
  context: PgErrorContext = 'generic',
): never {
  const pgError = extractPgError(error);
  const code = pgError?.code;

  switch (code) {
    case '23505':
      throw new ConflictException(duplicateMessage(context));
    case '23503':
      throw new ConflictException(
        'Referência inválida: o registro relacionado não existe',
      );
    case '22003':
      throw new BadRequestException('Valor excede o limite suportado');
    case '23514':
      logger.warn(
        `Violação de CHECK constraint (${pgError?.constraint ?? 'desconhecida'}): ${
          pgError?.detail ?? pgError?.message ?? 'sem detalhe'
        }`,
      );
      throw new ConflictException(
        'Operação viola uma restrição de integridade dos dados',
      );
    case '40001':
    case '40P01':
      throw new ServiceUnavailableException(
        'Conflito temporário no banco de dados. Tente novamente.',
      );
    default:
      throw error;
  }
}

function duplicateMessage(context: PgErrorContext): string {
  switch (context) {
    case 'email':
      return 'E-mail já cadastrado';
    case 'account':
      return 'Conta já existente para este usuário e moeda';
    default:
      return 'Registro já existente';
  }
}
