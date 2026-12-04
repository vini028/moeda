import { z } from 'zod';

const DECIMAL_36_8_REGEX = /^\d{1,28}(\.\d{1,8})?$/;

export const amountSchema = z
  .union([z.string(), z.number()])
  .transform((val) => (typeof val === 'number' ? val.toString() : val.trim()))
  .refine((val) => DECIMAL_36_8_REGEX.test(val), {
    message:
      'Valor deve ser um decimal positivo com até 28 dígitos inteiros e 8 casas decimais',
  })
  .refine((val) => Number(val) > 0, {
    message: 'Valor deve ser maior que zero',
  });

export const descriptionSchema = z
  .string()
  .trim()
  .min(1, 'Descrição não pode ser vazia')
  .max(255, 'Descrição deve ter no máximo 255 caracteres')
  .optional();

export const creditAccountSchema = z.object({
  amount: amountSchema,
  description: descriptionSchema,
});

export const debitAccountSchema = z.object({
  amount: amountSchema,
  description: descriptionSchema,
});

export type CreditAccountDto = z.infer<typeof creditAccountSchema>;
export type DebitAccountDto = z.infer<typeof debitAccountSchema>;