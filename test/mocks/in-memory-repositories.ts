import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  CreateUserRecordInput,
  PurgeResult,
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
import type {
  AccountAggregateRow,
  InvalidJournalEntryRow,
} from '../../src/ledger/repository/ledger-audit.repository';
import type {
  UserRole,
  UserStatus,
} from '../../src/db/schema/users.schema';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from '../../src/accounts/utils/decimal-amount.util';

/**
 * In-memory repository doubles for E2E tests.
 *
 * They replace ONLY the Drizzle-backed repositories, so the real NestJS
 * pipeline stays under test: controllers, ZodValidationPipe, ParseUUIDPipe,
 * JwtAuthGuard, RolesGuard, services and exception mapping. This keeps
 * `npm run test:e2e` deterministic without a running PostgreSQL instance.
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
  passwordChangedAt: Date;
  role: UserRole;
  status: UserStatus;
  deletionScheduledAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface InMemoryAccount extends Account {
  userId: string | null;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  createdAt: Date;
}

function toPublicUser(user: InMemoryUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt,
  };
}

function hasBalance(account: InMemoryAccount): boolean {
  return (
    parseDecimalToScaledBigInt(account.balance) !== 0n ||
    parseDecimalToScaledBigInt(account.lockedBalance) !== 0n
  );
}

export class InMemoryUsersRepository {
  readonly users: InMemoryUser[] = [];

  constructor(private readonly accountsRepository?: InMemoryAccountsRepository) {}

  findAll(limit = 20, offset = 0): PublicUser[] {
    return [...this.users]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(offset, offset + limit)
      .map(toPublicUser);
  }

  async findById(id: string): Promise<PublicUser | null> {
    const user = this.users.find((candidate) => candidate.id === id);
    return user ? toPublicUser(user) : null;
  }

  async findByIdWithHash(id: string): Promise<InMemoryUser | null> {
    return this.users.find((candidate) => candidate.id === id) ?? null;
  }

  async findByIdForAuth(id: string): Promise<{
    id: string;
    email: string;
    role: UserRole;
    status: UserStatus;
    passwordChangedAt: Date;
  } | null> {
    const user = this.users.find((candidate) => candidate.id === id);
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      passwordChangedAt: user.passwordChangedAt,
    };
  }

  async findByEmailWithHash(email: string): Promise<InMemoryUser | null> {
    return this.users.find((candidate) => candidate.email === email) ?? null;
  }

  async create(data: CreateUserRecordInput): Promise<PublicUser> {
    if (this.users.some((user) => user.email === data.email)) {
      throw DUPLICATE_KEY_ERROR();
    }

    const now = new Date();
    const created: InMemoryUser = {
      id: randomUUID(),
      name: data.name,
      email: data.email,
      passwordHash: data.passwordHash,
      passwordChangedAt: now,
      role: data.role ?? 'client',
      status: 'ACTIVE',
      deletionScheduledAt: null,
      deletedAt: null,
      createdAt: now,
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
    if (data.passwordChangedAt !== undefined) {
      user.passwordChangedAt = data.passwordChangedAt;
    }
    if (data.role !== undefined) user.role = data.role;
    if (data.status !== undefined) user.status = data.status;
    if (data.deletionScheduledAt !== undefined) {
      user.deletionScheduledAt = data.deletionScheduledAt;
    }
    if (data.deletedAt !== undefined) user.deletedAt = data.deletedAt;

    return toPublicUser(user);
  }

  private setAccountsStatus(userId: string, status: Account['status']) {
    for (const account of this.accountsRepository?.accounts ?? []) {
      if (account.userId === userId) {
        account.status = status;
        account.updatedAt = new Date();
      }
    }
  }

  private userAccounts(userId: string): InMemoryAccount[] {
    return (this.accountsRepository?.accounts ?? []).filter(
      (account) => account.userId === userId,
    );
  }

  async deactivate(id: string): Promise<PublicUser | null> {
    const target = this.users.find((candidate) => candidate.id === id);
    if (!target) {
      return null;
    }

    if (target.role === 'admin' && target.status === 'ACTIVE') {
      const activeAdmins = this.users.filter(
        (candidate) =>
          candidate.role === 'admin' && candidate.status === 'ACTIVE',
      ).length;
      if (activeAdmins <= 1) {
        throw new ConflictException(
          'Não é possível desativar o último administrador ativo',
        );
      }
    }

    const updated = await this.update(id, { status: 'DISABLED' });
    if (!updated) {
      return null;
    }
    this.setAccountsStatus(id, 'INACTIVE');
    return updated;
  }

  async reactivate(id: string): Promise<PublicUser | null> {
    const updated = await this.update(id, {
      status: 'ACTIVE',
      deletionScheduledAt: null,
      deletedAt: null,
    });
    if (!updated) {
      return null;
    }
    this.setAccountsStatus(id, 'ACTIVE');
    return updated;
  }

  async requestDeletion(
    id: string,
    deletionScheduledAt: Date,
  ): Promise<PublicUser | null> {
    const user = this.users.find((candidate) => candidate.id === id);
    if (!user) {
      return null;
    }

    const withBalance = this.userAccounts(id).filter(hasBalance);
    if (withBalance.length > 0) {
      throw new ConflictException({
        message: 'Transfira todo o saldo antes de excluir a conta',
        accounts: withBalance.map((account) => ({
          id: account.id,
          currency: account.currency,
          balance: account.balance,
          lockedBalance: account.lockedBalance,
        })),
      });
    }

    this.setAccountsStatus(id, 'INACTIVE');
    return this.update(id, {
      status: 'PENDING_DELETION',
      deletionScheduledAt,
    });
  }

  async purgeExpiredDeletions(
    now: Date,
    unusablePasswordHash: string,
  ): Promise<PurgeResult> {
    const purged: string[] = [];
    const skipped: string[] = [];

    for (const user of this.users) {
      if (
        user.status !== 'PENDING_DELETION' ||
        !user.deletionScheduledAt ||
        user.deletionScheduledAt.getTime() > now.getTime()
      ) {
        continue;
      }

      if (this.userAccounts(user.id).some(hasBalance)) {
        skipped.push(user.id);
        continue;
      }

      await this.update(user.id, {
        name: 'Usuário removido',
        email: `deleted+${user.id}@moeda.invalid`,
        passwordHash: unusablePasswordHash,
        status: 'DELETED',
        deletionScheduledAt: null,
        deletedAt: now,
      });
      purged.push(user.id);
    }

    return { purged, skipped };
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

  async findInternalAccount(
    type: InternalAccountType,
    currency: string,
  ): Promise<InMemoryAccount | null> {
    return (
      this.accounts.find(
        (account) =>
          account.type === type && account.currency === currency,
      ) ?? null
    );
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
  createdBy?: string | null;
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
      createdBy: data.createdBy ?? null,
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

export class InMemoryLedgerAuditRepository {
  constructor(
    private readonly accountsRepository: InMemoryAccountsRepository,
    private readonly ledgerRepository: InMemoryLedgerRepository,
  ) {}

  async getAccountAggregates(currency: string): Promise<AccountAggregateRow[]> {
    const accountsInCurrency = this.accountsRepository.accounts
      .filter((account) => account.currency === currency)
      .sort((a, b) => a.id.localeCompare(b.id));

    return accountsInCurrency.map((account) => {
      let credits = 0n;
      let debits = 0n;

      for (const posting of this.ledgerRepository.ledgerPostings) {
        if (posting.accountId !== account.id) {
          continue;
        }
        const scaled = parseDecimalToScaledBigInt(posting.amount);
        if (posting.type === 'credit') {
          credits += scaled;
        } else {
          debits += scaled;
        }
      }

      return {
        id: account.id,
        type: account.type,
        balance: account.balance,
        lockedBalance: account.lockedBalance,
        credits: formatScaledBigIntToDecimal(credits),
        debits: formatScaledBigIntToDecimal(debits),
      };
    });
  }

  async findInvalidJournalEntries(
    currency: string,
  ): Promise<InvalidJournalEntryRow[]> {
    const accountById = new Map(
      this.accountsRepository.accounts.map((account) => [account.id, account]),
    );
    const postingsByEntry = new Map<string, InMemoryLedgerPosting[]>();

    for (const posting of this.ledgerRepository.ledgerPostings) {
      const list = postingsByEntry.get(posting.journalEntryId) ?? [];
      list.push(posting);
      postingsByEntry.set(posting.journalEntryId, list);
    }

    const invalid: InvalidJournalEntryRow[] = [];

    for (const [journalEntryId, postings] of postingsByEntry.entries()) {
      const touchesCurrency = postings.some(
        (posting) => accountById.get(posting.accountId)?.currency === currency,
      );
      if (!touchesCurrency) {
        continue;
      }

      let debits = 0n;
      let credits = 0n;
      const currencies = new Set<string>();

      for (const posting of postings) {
        const scaled = parseDecimalToScaledBigInt(posting.amount);
        if (posting.type === 'debit') {
          debits += scaled;
        } else {
          credits += scaled;
        }
        const account = accountById.get(posting.accountId);
        if (account) {
          currencies.add(account.currency);
        }
      }

      const legs = postings.length;
      const currencyCount = currencies.size;

      if (debits !== credits || legs < 2 || currencyCount > 1) {
        invalid.push({
          journalEntryId,
          debits: formatScaledBigIntToDecimal(debits),
          credits: formatScaledBigIntToDecimal(credits),
          legs,
          currencies: currencyCount,
        });
      }
    }

    return invalid.sort((a, b) =>
      a.journalEntryId.localeCompare(b.journalEntryId),
    );
  }
}
