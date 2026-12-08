import type { UserRole } from '../../db/schema/users.schema';

export interface AuthenticatedRequest {
  user: {
    id: string;
    email?: string;
    role?: UserRole;
  };
}
