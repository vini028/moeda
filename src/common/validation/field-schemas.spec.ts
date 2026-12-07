import {
  emailSchema,
  passwordSchema,
  requiredPasswordSchema,
} from './field-schemas';

describe('field-schemas', () => {
  describe('emailSchema', () => {
    it('trims and lowercases the address', () => {
      expect(emailSchema.parse('  User@Example.COM ')).toBe('user@example.com');
    });

    it('rejects an invalid address with a Portuguese message', () => {
      const result = emailSchema.safeParse('not-an-email');

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe('E-mail inválido');
    });
  });

  describe('passwordSchema', () => {
    it('requires at least 8 characters', () => {
      const result = passwordSchema.safeParse('short');

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        'Senha deve ter pelo menos 8 caracteres',
      );
    });

    it('accepts exactly 72 bytes', () => {
      expect(passwordSchema.safeParse('a'.repeat(72)).success).toBe(true);
    });

    it('rejects more than 72 bytes', () => {
      const result = passwordSchema.safeParse('a'.repeat(73));

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        'Senha muito longa (máx. 72 bytes)',
      );
    });

    it('counts UTF-8 bytes rather than characters', () => {
      // 19 emoji x 4 bytes = 76 bytes, even though it is only 19 characters.
      const result = passwordSchema.safeParse('🔥'.repeat(19));

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        'Senha muito longa (máx. 72 bytes)',
      );
    });
  });

  describe('requiredPasswordSchema', () => {
    it('requires a non-empty value', () => {
      expect(requiredPasswordSchema.safeParse('').success).toBe(false);
    });

    it('accepts any non-empty value up to 72 bytes', () => {
      expect(requiredPasswordSchema.parse('x')).toBe('x');
    });
  });
});
