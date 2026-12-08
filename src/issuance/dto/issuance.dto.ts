import { z } from 'zod';
import {
  amountSchema,
  optionalReferenceSchema,
  requiredDescriptionSchema,
} from '../../common/validation/amount.schema';

export const issuanceSchema = z.object({
  accountId: z.string().uuid('ID da conta deve ser um UUID válido'),
  amount: amountSchema,
  description: requiredDescriptionSchema,
  reference: optionalReferenceSchema,
});

export type IssuanceDto = z.infer<typeof issuanceSchema>;
