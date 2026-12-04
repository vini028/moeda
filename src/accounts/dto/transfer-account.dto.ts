import { z } from 'zod';
import { amountSchema, descriptionSchema } from './balance-operation.dto';

export const transferAccountSchema = z.object({
  targetAccountId: z
    .string()
    .uuid('ID da conta de destino deve ser um UUID válido'),
  amount: amountSchema,
  description: descriptionSchema,
});

export type TransferAccountDto = z.infer<typeof transferAccountSchema>;