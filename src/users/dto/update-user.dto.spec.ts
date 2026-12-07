import {
  adminUpdateUserSchema,
  clientUpdateUserSchema,
  updateUserSchema,
} from './update-user.dto';

describe('update-user DTO schemas', () => {
  describe('clientUpdateUserSchema', () => {
    it('accepts an e-mail change with the current password', () => {
      expect(
        clientUpdateUserSchema.parse({
          email: ' New@Example.com ',
          currentPassword: 'current-password',
        }),
      ).toEqual({
        email: 'new@example.com',
        currentPassword: 'current-password',
      });
    });

    it('accepts a password change with the current password', () => {
      expect(
        clientUpdateUserSchema.parse({
          password: 'newpassword123',
          currentPassword: 'current-password',
        }),
      ).toEqual({
        password: 'newpassword123',
        currentPassword: 'current-password',
      });
    });

    it('requires the current password', () => {
      expect(
        clientUpdateUserSchema.safeParse({ email: 'new@example.com' }).success,
      ).toBe(false);
    });

    it('requires at least one field besides the current password', () => {
      expect(
        clientUpdateUserSchema.safeParse({ currentPassword: 'x' }).success,
      ).toBe(false);
    });

    it.each(['name', 'role', 'status'])(
      'rejects the admin-only field %p',
      (field) => {
        expect(
          clientUpdateUserSchema.safeParse({
            email: 'new@example.com',
            currentPassword: 'x',
            [field]: 'value',
          }).success,
        ).toBe(false);
      },
    );
  });

  describe('adminUpdateUserSchema', () => {
    it.each(['ACTIVE', 'DISABLED'])('accepts status %p', (status) => {
      expect(adminUpdateUserSchema.parse({ status })).toEqual({ status });
    });

    it.each(['PENDING_DELETION', 'DELETED', 'active'])(
      'rejects status %p',
      (status) => {
        expect(adminUpdateUserSchema.safeParse({ status }).success).toBe(false);
      },
    );

    it('rejects client-only fields', () => {
      expect(
        adminUpdateUserSchema.safeParse({
          status: 'ACTIVE',
          password: 'newpassword123',
        }).success,
      ).toBe(false);
    });
  });

  describe('updateUserSchema union', () => {
    it('routes a client payload through the client schema', () => {
      expect(
        updateUserSchema.parse({
          email: 'new@example.com',
          currentPassword: 'x',
        }),
      ).toMatchObject({ email: 'new@example.com' });
    });

    it('routes an admin payload through the admin schema', () => {
      expect(updateUserSchema.parse({ status: 'DISABLED' })).toEqual({
        status: 'DISABLED',
      });
    });
  });
});
