import { z } from 'zod';
import { requiredPasswordSchema } from '../../common/validation/field-schemas';

export const requestDeletionSchema = z
  .object({
    password: requiredPasswordSchema,
  })
  .strict();

export type RequestDeletionDto = z.infer<typeof requestDeletionSchema>;
