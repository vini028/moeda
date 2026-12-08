import { z } from 'zod';
import { parseDecimalToScaledBigInt } from '../../accounts/utils/decimal-amount.util';

const DECIMAL_36_8_REGEX = /^\d{1,28}(\.\d{1,8})?$/;

function formatNumericInput(value: number): string {
  if (!Number.isFinite(value)) {
    return 'NaN';
  }
  const str = value.toString();
  if (/e-\d+$/i.test(str)) {
    return value.toFixed(8).replace(/\.?0+$/, '');
  }
  return str;
}

/** Positive decimal compatible with numeric(36,8): up to 28 integer digits. */
export const amountSchema = z
  .union([z.string(), z.number()])
  .transform((val) =>
    typeof val === 'number' ? formatNumericInput(val) : val.trim(),
  )
  .refine((val) => DECIMAL_36_8_REGEX.test(val), {
    message:
      'Valor deve ser um decimal positivo com até 28 dígitos inteiros e 8 casas decimais',
  })
  .refine(
    (val) =>
      DECIMAL_36_8_REGEX.test(val) && parseDecimalToScaledBigInt(val) > 0n,
    {
      message: 'Valor deve ser maior que zero',
    },
  );

/**
 * Mandatory for every balance-changing operation so the immutable ledger has
 * an audit trail. Min 3 characters avoids meaningless entries like "-".
 */
export const requiredDescriptionSchema = z
  .string()
  .trim()
  .min(3, 'Descrição deve ter pelo menos 3 caracteres')
  .max(255, 'Descrição deve ter no máximo 255 caracteres');

export const optionalDescriptionSchema = requiredDescriptionSchema.optional();

export const optionalReferenceSchema = z
  .string()
  .trim()
  .min(1, 'Referência não pode ser vazia')
  .max(255, 'Referência deve ter no máximo 255 caracteres')
  .optional();
