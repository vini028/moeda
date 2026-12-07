import { z } from 'zod';

export const listUsersSchema = z.object({
  limit: z.coerce
    .number()
    .int('Limite deve ser um número inteiro')
    .min(1, 'Limite deve ser no mínimo 1')
    .max(100, 'Limite deve ser no máximo 100')
    .default(20),
  offset: z.coerce
    .number()
    .int('Offset deve ser um número inteiro')
    .min(0, 'Offset deve ser no mínimo 0')
    .default(0),
});

export type ListUsersDto = z.infer<typeof listUsersSchema>;
