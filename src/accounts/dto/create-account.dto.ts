import { z } from 'zod';
import { currencySchema } from '../../common/validation/field-schemas';

export const createAccountSchema = z.object({
  currency: currencySchema.default('STBC'),
});

export type CreateAccountDto = z.infer<typeof createAccountSchema>;
