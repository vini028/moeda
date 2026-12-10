import { z } from 'zod';
import { OUTBOX_EVENT_TYPES } from '../../db/schema/outbox-events.schema';

export const createWebhookEndpointSchema = z.object({
  url: z.string().trim().url().max(2048),
  eventTypes: z
    .array(z.enum(OUTBOX_EVENT_TYPES))
    .min(1, 'Informe ao menos um tipo de evento')
    .max(OUTBOX_EVENT_TYPES.length),
});

export type CreateWebhookEndpointDto = z.infer<
  typeof createWebhookEndpointSchema
>;

export const listWebhooksSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListWebhooksDto = z.infer<typeof listWebhooksSchema>;

export const updateWebhookEndpointSchema = z
  .object({
    active: z.boolean().optional(),
    eventTypes: z.array(z.enum(OUTBOX_EVENT_TYPES)).min(1).optional(),
  })
  .refine((v) => v.active !== undefined || v.eventTypes !== undefined, {
    message: 'Informe active e/ou eventTypes',
  });
export type UpdateWebhookEndpointDto = z.infer<
  typeof updateWebhookEndpointSchema
>;
