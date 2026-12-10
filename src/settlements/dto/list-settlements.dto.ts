import { z } from 'zod';
import {
  SETTLEMENT_KINDS,
  SETTLEMENT_STATUSES,
} from '../../db/schema/settlements.schema';

export const listSettlementsSchema = z.object({
  status: z.enum(SETTLEMENT_STATUSES).optional(),
  kind: z.enum(SETTLEMENT_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListSettlementsDto = z.infer<typeof listSettlementsSchema>;
