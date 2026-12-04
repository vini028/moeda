import { z } from 'zod';

export const createAccountSchema = z.object({
  currency: z
    .string()
    .trim()
    .min(2, 'Moeda deve ter pelo menos 2 caracteres')
    .max(16, 'Moeda deve ter no máximo 16 caracteres')
    .toUpperCase()
    .default('STBC'),
});

export type CreateAccountDto = z.infer<typeof createAccountSchema>;