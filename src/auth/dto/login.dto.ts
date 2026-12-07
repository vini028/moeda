import { z } from 'zod';
import {
  emailSchema,
  requiredPasswordSchema,
} from '../../common/validation/field-schemas';

export const loginSchema = z.object({
  email: emailSchema,
  password: requiredPasswordSchema,
});

export type LoginDto = z.infer<typeof loginSchema>;
