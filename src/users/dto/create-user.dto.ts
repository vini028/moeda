import { z } from 'zod';

export const createUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Nome deve ter pelo menos 2 caracteres')
    .max(255),
  email: z
    .string()
    .trim()
    .email('E-mail inválido')
    .max(255)
    .toLowerCase(),
  password: z
    .string()
    .min(8, 'Senha deve ter pelo menos 8 caracteres')
    .max(128, 'Senha muito longa'),
});

export type CreateUserDto = z.infer<typeof createUserSchema>;