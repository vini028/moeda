import { z } from 'zod';
import { amountSchema, optionalDescriptionSchema } from './balance-operation.dto';

export const transferAccountSchema = z.object({
  targetAccountId: z
    .string()
    .uuid('ID da conta de destino deve ser um UUID válido'),
  amount: amountSchema,
  description: optionalDescriptionSchema,
});

export type TransferAccountDto = z.infer<typeof transferAccountSchema>;
