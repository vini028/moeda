import { z } from 'zod';
import {
  amountSchema,
  optionalReferenceSchema,
  requiredDescriptionSchema,
} from '../../common/validation/amount.schema';

export const reserveOperationSchema = z.object({
  amount: amountSchema,
  reference: optionalReferenceSchema,
  description: requiredDescriptionSchema,
});

export type ReserveOperationDto = z.infer<typeof reserveOperationSchema>;
