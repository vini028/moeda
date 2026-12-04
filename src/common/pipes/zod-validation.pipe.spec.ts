import { BadRequestException } from '@nestjs/common';
import * as z from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe';

const schema = z.object({
  name: z.string().trim().min(2, 'Nome deve ter pelo menos 2 caracteres'),
  email: z.string().trim().email('E-mail inválido'),
  password: z.string().min(8, 'Senha deve ter pelo menos 8 caracteres'),
});

describe('ZodValidationPipe', () => {
  let pipe: ZodValidationPipe;

  beforeEach(() => {
    pipe = new ZodValidationPipe(schema);
  });

  describe('transform', () => {
    it('returns the parsed data when validation passes', () => {
      const result = pipe.transform({
        name: '  John Doe  ',
        email: 'john@example.com',
        password: 'password123',
      });

      expect(result).toEqual({
        name: 'John Doe',
        email: 'john@example.com',
        password: 'password123',
      });
    });

    it('throws BadRequestException when validation fails', () => {
      expect(() =>
        pipe.transform({
          name: 'J',
          email: 'not-an-email',
          password: 'short',
        }),
      ).toThrow(BadRequestException);
    });

    it('exposes field errors in the exception response', () => {
      try {
        pipe.transform({
          name: 'J',
          email: 'not-an-email',
          password: 'short',
        });
        fail('Expected ZodValidationPipe to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        const response = (error as BadRequestException).getResponse() as {
          message: string;
          errors: Record<string, string[]>;
        };

        expect(response.message).toBe(
          'Falha na validação dos dados de entrada',
        );
        expect(response.errors.name).toBeDefined();
        expect(response.errors.email).toBeDefined();
        expect(response.errors.password).toBeDefined();
      }
    });

    it('rejects missing required fields', () => {
      expect(() => pipe.transform({})).toThrow(BadRequestException);
    });
  });
});
