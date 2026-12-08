import { createAccountSchema } from './create-account.dto';
import {
  amountSchema,
  requiredDescriptionSchema,
} from '../../common/validation/amount.schema';
import { transferAccountSchema } from './transfer-account.dto';

describe('accounts DTO schemas', () => {
  describe('createAccountSchema', () => {
    it('defaults to STBC', () => {
      expect(createAccountSchema.parse({})).toEqual({ currency: 'STBC' });
    });

    it('trims and uppercases the currency', () => {
      expect(createAccountSchema.parse({ currency: ' stbc ' })).toEqual({
        currency: 'STBC',
      });
    });

    it('accepts letters and digits (2-16 chars)', () => {
      expect(createAccountSchema.parse({ currency: 'usd1' }).currency).toBe(
        'USD1',
      );
    });

    it.each(['S', 'STBC-USD', 'ST BC', 'ST@C'])(
      'rejects invalid currency %p',
      (currency) => {
        expect(createAccountSchema.safeParse({ currency }).success).toBe(false);
      },
    );
  });

  describe('amountSchema', () => {
    it('accepts string and numeric amounts and normalizes whitespace', () => {
      expect(amountSchema.parse(' 10.5 ')).toBe('10.5');
      expect(amountSchema.parse(10)).toBe('10');
      expect(amountSchema.parse(0.00000001)).toBe('0.00000001');
    });

    it.each(['0', '0.00000000', '-1', 'abc', '1.123456789', '1,5'])(
      'rejects %p',
      (amount) => {
        expect(amountSchema.safeParse(amount).success).toBe(false);
      },
    );
  });

  describe('requiredDescriptionSchema', () => {
    it('trims and accepts 3-255 characters', () => {
      expect(requiredDescriptionSchema.parse('  crédito  ')).toBe('crédito');
    });

    it('rejects descriptions shorter than 3 characters', () => {
      expect(requiredDescriptionSchema.safeParse('ab').success).toBe(false);
    });

    it('rejects descriptions longer than 255 characters', () => {
      expect(
        requiredDescriptionSchema.safeParse('a'.repeat(256)).success,
      ).toBe(false);
    });
  });

  describe('transferAccountSchema', () => {
    const targetAccountId = '9c3e1a4b-2d5f-4e78-9a1b-3c4d5e6f7a8b';

    it('accepts a valid UUID, amount and optional description', () => {
      expect(
        transferAccountSchema.parse({ targetAccountId, amount: '10' }),
      ).toEqual({ targetAccountId, amount: '10' });
    });

    it('rejects a non-UUID target account', () => {
      expect(
        transferAccountSchema.safeParse({
          targetAccountId: 'not-a-uuid',
          amount: '10',
        }).success,
      ).toBe(false);
    });

    it('rejects a description that is too short when provided', () => {
      expect(
        transferAccountSchema.safeParse({
          targetAccountId,
          amount: '10',
          description: 'ab',
        }).success,
      ).toBe(false);
    });
  });
});
