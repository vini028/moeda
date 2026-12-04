import { randomUUID } from 'node:crypto';
import type {
  CreateUserRecordInput,
  UpdateUserRecordInput,
} from '../../src/users/repository/users.repository';
import type {
  Account,
  CreateAccountInput,
  InternalAccountType,
} from '../../src/accounts/repository/accounts.repository';
import type {
  CreateJournalEntryInput,
  CreateLedgerPostingInput,
} from '../../src/ledger/repository/ledger.repository';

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

export interface InMemoryAccount extends Account {
  userId: string | null;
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
        account.type === 'USER' &&
        account.userId === data.userId &&
        account.currency === data.currency,
    );
    if (alreadyExists) {
      throw DUPLICATE_KEY_ERROR();
    }

    const now = new Date();
    const created: InMemoryAccount = {
      id: randomUUID(),
      userId: data.userId,
      type: 'USER',
      currency: data.currency,
      balance: '0.00000000',
      lockedBalance: '0.00000000',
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

  async findByIdForUpdate(id: string): Promise<InMemoryAccount | null> {
    return this.findById(id);
  }

  async lockAccounts(ids: string[]): Promise<InMemoryAccount[]> {
    const ordered = [...new Set(ids)].sort();
    return ordered
      .map((id) => this.accounts.find((account) => account.id === id))
      .filter((account): account is InMemoryAccount => account !== undefined);
  }

  async ensureInternalAccount(
    type: InternalAccountType,
    currency: string,
  ): Promise<InMemoryAccount> {
    const existing = this.accounts.find(
      (account) => account.type === type && account.currency === currency,
    );
    if (existing) {
      return existing;
    }

    const now = new Date();
    const created: InMemoryAccount = {
      id: randomUUID(),
      userId: null,
      type,
      currency,
      balance: '0.00000000',
      lockedBalance: '0.00000000',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.push(created);
    return created;
  }

  findByUserId(userId: string): InMemoryAccount[] {
    return this.accounts.filter(
      (account) => account.type === 'USER' && account.userId === userId,
    );
  }

  async transaction<T>(
    callback: (executor: InMemoryAccountsRepository) => Promise<T>,
  ): Promise<T> {
    const snapshot = this.accounts.map((account) => ({ ...account }));
    try {
      return await callback(this);
    } catch (error) {
      this.accounts.splice(0, this.accounts.length, ...snapshot);
      throw error;
    }
  }

  async updateBalances(
    id: string,
    nextValues: { balance: string; lockedBalance: string },
  ): Promise<InMemoryAccount | null> {
    const account = this.accounts.find((candidate) => candidate.id === id);
    if (!account) {
      return null;
    }
    account.balance = nextValues.balance;
    account.lockedBalance = nextValues.lockedBalance;
    account.updatedAt = new Date();
    return account;
  }
}

export interface InMemoryJournalEntry {
  id: string;
  description: string;
  type: string;
  createdAt: Date;
}

export interface InMemoryLedgerPosting {
  id: string;
  accountId: string;
  journalEntryId: string;
  amount: string;
  type: string;
  createdAt: Date;
}

export class InMemoryLedgerRepository {
  readonly journalEntries: InMemoryJournalEntry[] = [];
  readonly ledgerPostings: InMemoryLedgerPosting[] = [];

  async createJournalEntry(data: CreateJournalEntryInput) {
    const entry: InMemoryJournalEntry = {
      id: randomUUID(),
      description: data.description,
      type: data.type,
      createdAt: new Date(),
    };
    this.journalEntries.push(entry);
    return entry;
  }

  async createPostings(postings: CreateLedgerPostingInput[]) {
    const created = postings.map((posting) => ({
      id: randomUUID(),
      ...posting,
      createdAt: new Date(),
    }));
    this.ledgerPostings.push(...created);
    return created;
  }

  findPostingsByAccountId(accountId: string) {
    return this.ledgerPostings.filter(
      (posting) => posting.accountId === accountId,
    );
  }

  findPostingsByJournalEntryId(journalEntryId: string) {
    return this.ledgerPostings.filter(
      (posting) => posting.journalEntryId === journalEntryId,
    );
  }
}
