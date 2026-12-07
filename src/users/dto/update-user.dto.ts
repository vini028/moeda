import { z } from 'zod';
import {
  emailSchema,
  passwordSchema,
  requiredPasswordSchema,
} from '../../common/validation/field-schemas';
import {
  ADMIN_ASSIGNABLE_USER_STATUSES,
  ACTIVE_USER_STATUS,
  DISABLED_USER_STATUS,
} from '../../db/schema/users.schema';

/**
 * A client may only edit their own e-mail/password, and must confirm the
 * current password. `name`, `role` and `status` are intentionally rejected by
 * the strict schema.
 */
export const clientUpdateUserSchema = z
  .object({
    email: emailSchema.optional(),
    password: passwordSchema.optional(),
    currentPassword: requiredPasswordSchema,
  })
  .strict()
  .refine((data) => data.email !== undefined || data.password !== undefined, {
    message: 'Informe ao menos um campo (e-mail ou senha) para atualizar',
    path: ['email'],
  });

/**
 * An admin may only toggle the status of another user. E-mail, password, role
 * and name are rejected by the strict schema.
 */
export const adminUpdateUserSchema = z
  .object({
    status: z.enum(ADMIN_ASSIGNABLE_USER_STATUSES, {
      message: `Status deve ser ${ACTIVE_USER_STATUS} ou ${DISABLED_USER_STATUS}`,
    }),
  })
  .strict();

export const updateUserSchema = z.union([
  clientUpdateUserSchema,
  adminUpdateUserSchema,
]);

export type ClientUpdateUserDto = z.infer<typeof clientUpdateUserSchema>;
export type AdminUpdateUserDto = z.infer<typeof adminUpdateUserSchema>;
export type UpdateUserDto = z.infer<typeof updateUserSchema>;
