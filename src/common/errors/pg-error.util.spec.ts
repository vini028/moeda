import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { extractPgError, mapPgError } from './pg-error.util';

describe('pg-error.util', () => {
  describe('extractPgError', () => {
    it('returns null for non-object errors', () => {
      expect(extractPgError('boom')).toBeNull();
      expect(extractPgError(undefined)).toBeNull();
    });

    it('reads the code directly from the error', () => {
      expect(extractPgError({ code: '23505' })).toMatchObject({
        code: '23505',
      });
    });

    it('reads a driver-wrapped error from cause', () => {
      expect(extractPgError({ cause: { code: '23503' } })).toMatchObject({
        code: '23503',
      });
    });

    it('returns null when neither the error nor cause has a code', () => {
      expect(extractPgError({ cause: { message: 'no code' } })).toBeNull();
    });
  });

  describe('mapPgError', () => {
    it('maps unique violations using the e-mail message', () => {
      expect(() => mapPgError({ code: '23505' }, 'email')).toThrow(
        new ConflictException('E-mail já cadastrado'),
      );
    });

    it('maps unique violations using the account message', () => {
      expect(() => mapPgError({ code: '23505' }, 'account')).toThrow(
        new ConflictException('Conta já existente para este usuário e moeda'),
      );
    });

    it('maps foreign key violations to Conflict', () => {
      expect(() => mapPgError({ code: '23503' })).toThrow(ConflictException);
    });

    it('maps numeric overflow to BadRequest', () => {
      expect(() => mapPgError({ code: '22003' })).toThrow(BadRequestException);
    });

    it('maps CHECK violations to Conflict', () => {
      expect(() =>
        mapPgError({ code: '23514', constraint: 'accounts_balance_check' }),
      ).toThrow(ConflictException);
    });

    it.each(['40001', '40P01'])('maps %s to a retryable ServiceUnavailable', (code) => {
      expect(() => mapPgError({ code })).toThrow(ServiceUnavailableException);
    });

    it('rethrows unknown errors untouched', () => {
      const original = new Error('unexpected');

      expect(() => mapPgError(original)).toThrow(original);
    });

    it('maps an error wrapped in cause', () => {
      expect(() => mapPgError({ cause: { code: '23505' } }, 'email')).toThrow(
        ConflictException,
      );
    });
  });
});
