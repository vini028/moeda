import { randomUUID } from 'node:crypto';
import type {
  CreateUserRecordInput,
  UpdateUserRecordInput,
} from '../../src/users/repository/users.repository';
import type { CreateAccountInput } from '../../src/accounts/repository/accounts.repository';

/**
 * In-memory repository doubles for E2E tests.
 *
 * They replace ONLY the Drizzle-backed repositories, so the real NestJS
 * pipeline stays under test: controllers, ZodValidationPipe, ParseUUIDPipe,
 * JwtAuthGuard, services and exception mapping. This keeps `npm run test:e2e`
 * deterministic without a running PostgreSQL instance.
 */

export const USER_A_ID = '550e8400-e29b-41d4-a716-446655440000';
export const USER_B_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
export const MISSING_ID = '123e4567-e89b-12d3-a456-426614174000';
export const ACCOUNT_A_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';

const DUPLICATE_KEY_ERROR = () =>
  Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
  });

export interface InMemoryUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

export interface InMemoryAccount {
  id: string;
  userId: string;
  currency: string;
  balance: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
}

function toPublicUser(user: InMemoryUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

export class InMemoryUsersRepository {
  readonly users: InMemoryUser[] = [];

  findAll(): PublicUser[] {
    return this.users.map(toPublicUser);
  }

  async findById(id: string): Promise<PublicUser | null> {
    const user = this.users.find((candidate) => candidate.id === id);
    return user ? toPublicUser(user) : null;
  }

  async findByEmailWithHash(email: string): Promise<InMemoryUser | null> {
    return this.users.find((candidate) => candidate.email === email) ?? null;
  }

  async create(data: CreateUserRecordInput): Promise<PublicUser> {
    if (this.users.some((user) => user.email === data.email)) {
      throw DUPLICATE_KEY_ERROR();
    }

    const created: InMemoryUser = {
      id: randomUUID(),
      name: data.name,
      email: data.email,
      passwordHash: data.passwordHash,
      createdAt: new Date(),
    };
    this.users.push(created);
    return toPublicUser(created);
  }

  async update(
    id: string,
    data: UpdateUserRecordInput,
  ): Promise<PublicUser | null> {
    const user = this.users.find((candidate) => candidate.id === id);
    if (!user) {
      return null;
    }

    if (
      data.email !== undefined &&
      this.users.some(
        (candidate) => candidate.email === data.email && candidate.id !== id,
      )
    ) {
      throw DUPLICATE_KEY_ERROR();
    }

    if (data.name !== undefined) user.name = data.name;
    if (data.email !== undefined) user.email = data.email;
    if (data.passwordHash !== undefined) user.passwordHash = data.passwordHash;

    return toPublicUser(user);
  }

  async remove(id: string): Promise<{ id: string } | null> {
    const index = this.users.findIndex((candidate) => candidate.id === id);
    if (index === -1) {
      return null;
    }

    const [deleted] = this.users.splice(index, 1);
    return { id: deleted.id };
  }
}

export class InMemoryAccountsRepository {
  readonly accounts: InMemoryAccount[] = [];

  async create(data: CreateAccountInput): Promise<InMemoryAccount> {
    const alreadyExists = this.accounts.some(
      (account) =>
        account.userId === data.userId && account.currency === data.currency,
    );
    if (alreadyExists) {
      throw DUPLICATE_KEY_ERROR();
    }

    const now = new Date();
    const created: InMemoryAccount = {
      id: randomUUID(),
      userId: data.userId,
      currency: data.currency,
      balance: '0',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.push(created);
    return created;
  }

  async findById(id: string): Promise<InMemoryAccount | null> {
    return this.accounts.find((account) => account.id === id) ?? null;
  }

  findByUserId(userId: string): InMemoryAccount[] {
    return this.accounts.filter((account) => account.userId === userId);
  }

  // Phase 4 helpers are not exercised yet, but keep the repository contract.
  async transaction<T>(
    callback: (executor: InMemoryAccountsRepository) => Promise<T>,
  ): Promise<T> {
    return callback(this);
  }

  async findByIdForUpdate(id: string): Promise<InMemoryAccount | null> {
    return this.findById(id);
  }

  async updateBalance(
    id: string,
    nextBalance: string,
  ): Promise<InMemoryAccount | null> {
    const account = this.accounts.find((candidate) => candidate.id === id);
    if (!account) {
      return null;
    }
    account.balance = nextBalance;
    account.updatedAt = new Date();
    return account;
  }
}
