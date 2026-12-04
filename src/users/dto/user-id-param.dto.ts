import { z } from 'zod';

export const userIdParamSchema = z.string().uuid('ID de usuário deve ser um UUID válido');