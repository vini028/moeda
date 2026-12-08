import { z } from 'zod';
import {
  amountSchema,
  optionalDescriptionSchema,
  optionalReferenceSchema,
  requiredDescriptionSchema,
} from '../../common/validation/amount.schema';

export const createHoldSchema = z.object({
  amount: amountSchema,
  description: requiredDescriptionSchema,
  reference: optionalReferenceSchema,
});

export type CreateHoldDto = z.infer<typeof createHoldSchema>;

export const holdActionSchema = z.object({
  amount: amountSchema.optional(),
  description: optionalDescriptionSchema,
});

export type HoldActionDto = z.infer<typeof holdActionSchema>;
