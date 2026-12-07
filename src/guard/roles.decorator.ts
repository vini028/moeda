import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../db/schema/users.schema';

export const ROLES_KEY = 'roles';

/**
 * Declares the roles allowed to reach a route. Enforced by RolesGuard, which
 * must run after JwtAuthGuard (so request.user is already populated).
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
