import { z } from 'zod';

export const listReconciliationRunsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListReconciliationRunsDto = z.infer<
  typeof listReconciliationRunsSchema
>;
