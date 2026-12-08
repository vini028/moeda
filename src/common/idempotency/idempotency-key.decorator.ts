import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_.:-]{8,255}$/);

/**
 * Reads and validates the mandatory `Idempotency-Key` header. Any missing or
 * malformed value is a client error, never a silent no-op.
 */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
    }>();
    const raw = request.headers['idempotency-key'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const parsed = idempotencyKeySchema.safeParse(value);

    if (!parsed.success) {
      throw new BadRequestException('Cabeçalho Idempotency-Key obrigatório');
    }

    return parsed.data;
  },
);
