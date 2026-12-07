import { z } from 'zod';
import { CURRENCY_REGEX } from '../../db/schema/accounts.schema';

/**
 * Shared field schemas so register/login/users all apply the same
 * normalization and Portuguese error messages.
 */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(255, 'E-mail deve ter no máximo 255 caracteres')
  .pipe(z.email('E-mail inválido'));

export const passwordSchema = z
  .string()
  .min(8, 'Senha deve ter pelo menos 8 caracteres')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'Senha muito longa (máx. 72 bytes)',
  );

export const requiredPasswordSchema = z
  .string()
  .min(1, 'Senha é obrigatória')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'Senha muito longa (máx. 72 bytes)',
  );

/**
 * Currency codes are normalized to upper case and validated against the same
 * regex used by the database CHECK constraint.
 */
export const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    CURRENCY_REGEX,
    'Moeda deve conter apenas letras maiúsculas e números (2 a 16 caracteres)',
  );
