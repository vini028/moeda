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
  HoldLockedRow,
  InvalidJournalEntryRow,
  ReserveAggregateRow,
} from '../../src/ledger/repository/ledger-audit.repository';
import type {
  IdempotencyKeyRow,
  InsertIdempotencyKeyInput,
} from '../../src/common/idempotency/idempotency.repository';
import type {
  InsertReserveEntryInput,
  Reserve,
  ReserveEntry,
} from '../../src/reserves/repository/reserves.repository';
import type {
  CreateHoldInput,
  Hold,
  UpdateHoldInput,
} from '../../src/holds/repository/holds.repository';
import type { UserRole, UserStatus } from '../../src/db/schema/users.schema';
import type {
  OutboxEvent,
  OutboxAggregateType,
  OutboxEventType,
  OutboxEventStatus,
} from '../../src/db/schema/outbox-events.schema';
import type {
  Settlement,
  SettlementKind,
  SettlementStatus,
} from '../../src/db/schema/settlements.schema';
import type {
  ReconciliationRun,
  ReconciliationTrigger,
} from '../../src/db/schema/reconciliation-runs.schema';
import type { UserNotification } from '../../src/db/schema/user-notifications.schema';
import type {
  WebhookDelivery,
  WebhookDeliveryStatus,
} from '../../src/db/schema/webhook-deliveries.schema';
import type { WebhookEndpoint } from '../../src/db/schema/webhook-endpoints.schema';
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

  constructor(
    private readonly accountsRepository?: InMemoryAccountsRepository,
  ) {}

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

  async requestDeletionInTransaction(
    id: string,
    deletionScheduledAt: Date,
  ): Promise<PublicUser | null> {
    return this.requestDeletion(id, deletionScheduledAt);
  }

  async transaction<T>(
    callback: (executor: InMemoryUsersRepository) => Promise<T>,
  ): Promise<T> {
    return callback(this);
  }

  async findFirstActiveAdminId(): Promise<string | null> {
    const admin = [...this.users]
      .filter((u) => u.role === 'admin' && u.status === 'ACTIVE')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    return admin?.id ?? null;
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
        (account) => account.type === type && account.currency === currency,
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
  reference?: string | null;
  idempotencyKey?: string | null;
  holdId?: string | null;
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
      reference: data.reference ?? null,
      idempotencyKey: data.idempotencyKey ?? null,
      holdId: data.holdId ?? null,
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
    private readonly reservesRepository: InMemoryReservesRepository,
    private readonly holdsRepository: InMemoryHoldsRepository,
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

  async getReserveAggregate(
    currency: string,
  ): Promise<ReserveAggregateRow | null> {
    const reserve = this.reservesRepository.findReserveSync(currency);
    if (!reserve) {
      return null;
    }

    let deposits = 0n;
    let withdrawals = 0n;
    for (const entry of this.reservesRepository.entries) {
      if (entry.currency !== currency) {
        continue;
      }
      const scaled = parseDecimalToScaledBigInt(entry.amount);
      if (entry.type === 'deposit') {
        deposits += scaled;
      } else {
        withdrawals += scaled;
      }
    }

    return {
      currency,
      balance: reserve.balance,
      deposits: formatScaledBigIntToDecimal(deposits),
      withdrawals: formatScaledBigIntToDecimal(withdrawals),
    };
  }

  async getHoldLockedAggregates(currency: string): Promise<HoldLockedRow[]> {
    const accountsInCurrency = this.accountsRepository.accounts
      .filter(
        (account) => account.currency === currency && account.type === 'USER',
      )
      .sort((a, b) => a.id.localeCompare(b.id));

    return accountsInCurrency.map((account) => {
      let remaining = 0n;
      for (const hold of this.holdsRepository.holds) {
        if (hold.accountId !== account.id || hold.status !== 'ACTIVE') {
          continue;
        }
        remaining +=
          parseDecimalToScaledBigInt(hold.amount) -
          parseDecimalToScaledBigInt(hold.releasedAmount) -
          parseDecimalToScaledBigInt(hold.capturedAmount);
      }

      return {
        accountId: account.id,
        lockedBalance: account.lockedBalance,
        activeHoldRemaining: formatScaledBigIntToDecimal(remaining),
      };
    });
  }
}

/** In-memory idempotency keys. Serialises transactions like the DB unique row. */
export class InMemoryIdempotencyRepository {
  readonly keys = new Map<string, IdempotencyKeyRow>();
  private tail: Promise<void> = Promise.resolve();

  private static scopeKey(scope: string, key: string): string {
    return `${scope}\u0000${key}`;
  }

  async transaction<T>(
    callback: (executor: InMemoryIdempotencyRepository) => Promise<T>,
  ): Promise<T> {
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => current);
    await previous;

    const snapshot = new Map(
      [...this.keys.entries()].map(([id, row]) => [id, { ...row }]),
    );

    try {
      return await callback(this);
    } catch (error) {
      this.keys.clear();
      for (const [id, row] of snapshot) {
        this.keys.set(id, row);
      }
      throw error;
    } finally {
      release();
    }
  }

  async deleteExpired(scope: string, key: string, now: Date): Promise<void> {
    const id = InMemoryIdempotencyRepository.scopeKey(scope, key);
    const row = this.keys.get(id);
    if (row && row.expiresAt.getTime() <= now.getTime()) {
      this.keys.delete(id);
    }
  }

  async insertIfAbsent(
    input: InsertIdempotencyKeyInput,
  ): Promise<IdempotencyKeyRow | null> {
    const id = InMemoryIdempotencyRepository.scopeKey(input.scope, input.key);
    if (this.keys.has(id)) {
      return null;
    }
    const row: IdempotencyKeyRow = {
      id: randomUUID(),
      scope: input.scope,
      key: input.key,
      requestHash: input.requestHash,
      responseStatus: null,
      responseBody: null,
      createdAt: new Date(),
      expiresAt: input.expiresAt,
    };
    this.keys.set(id, row);
    return { ...row };
  }

  async findForUpdate(
    scope: string,
    key: string,
  ): Promise<IdempotencyKeyRow | null> {
    const id = InMemoryIdempotencyRepository.scopeKey(scope, key);
    const row = this.keys.get(id);
    return row ? { ...row } : null;
  }

  async complete(id: string, status: number, body: unknown): Promise<void> {
    for (const [key, row] of this.keys.entries()) {
      if (row.id === id) {
        this.keys.set(key, {
          ...row,
          responseStatus: status,
          responseBody: body,
        });
        return;
      }
    }
  }

  async purgeExpired(now: Date): Promise<number> {
    let removed = 0;
    for (const [id, row] of this.keys.entries()) {
      if (row.expiresAt.getTime() <= now.getTime()) {
        this.keys.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

/** In-memory reserves with immutable entries. */
export class InMemoryReservesRepository {
  readonly reserves = new Map<string, Reserve>();
  readonly entries: ReserveEntry[] = [];

  findReserveSync(currency: string): Reserve | null {
    return this.reserves.get(currency) ?? null;
  }

  async lockReserve(currency: string): Promise<Reserve> {
    let reserve = this.reserves.get(currency);
    if (!reserve) {
      reserve = {
        currency,
        balance: '0.00000000',
        updatedAt: new Date(),
      };
      this.reserves.set(currency, reserve);
    }
    return { ...reserve };
  }

  async findReserve(currency: string): Promise<Reserve | null> {
    const reserve = this.reserves.get(currency);
    return reserve ? { ...reserve } : null;
  }

  async updateBalance(currency: string, balance: string): Promise<Reserve> {
    const reserve = this.reserves.get(currency);
    if (!reserve) {
      throw new Error(`Reserva ${currency} não encontrada`);
    }
    reserve.balance = balance;
    reserve.updatedAt = new Date();
    return { ...reserve };
  }

  async insertEntry(input: InsertReserveEntryInput): Promise<ReserveEntry> {
    const entry: ReserveEntry = {
      id: randomUUID(),
      currency: input.currency,
      type: input.type,
      amount: input.amount,
      reference: input.reference ?? null,
      description: input.description,
      createdBy: input.createdBy,
      idempotencyKey: input.idempotencyKey ?? null,
      createdAt: new Date(),
    };
    this.entries.push(entry);
    return entry;
  }

  async findEntries(currency: string): Promise<ReserveEntry[]> {
    return this.entries.filter((entry) => entry.currency === currency);
  }
}

/** In-memory holds with the same lifecycle rules as the SQL schema. */
export class InMemoryHoldsRepository {
  readonly holds: Hold[] = [];

  async create(input: CreateHoldInput): Promise<Hold> {
    const now = new Date();
    const hold: Hold = {
      id: randomUUID(),
      accountId: input.accountId,
      amount: input.amount,
      releasedAmount: '0.00000000',
      capturedAmount: '0.00000000',
      status: 'ACTIVE',
      reference: input.reference ?? null,
      description: input.description,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    };
    this.holds.push(hold);
    return { ...hold };
  }

  async findById(id: string): Promise<Hold | null> {
    const hold = this.holds.find((candidate) => candidate.id === id);
    return hold ? { ...hold } : null;
  }

  async findByIdForUpdate(id: string): Promise<Hold | null> {
    return this.findById(id);
  }

  async update(id: string, input: UpdateHoldInput): Promise<Hold> {
    const hold = this.holds.find((candidate) => candidate.id === id);
    if (!hold) {
      throw new Error(`Hold ${id} não encontrado`);
    }
    hold.releasedAmount = input.releasedAmount;
    hold.capturedAmount = input.capturedAmount;
    hold.status = input.status;
    hold.updatedAt = new Date();
    return { ...hold };
  }

  async findByAccountId(accountId: string): Promise<Hold[]> {
    return this.holds
      .filter((hold) => hold.accountId === accountId)
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      );
  }
}

export class InMemoryOutboxRepository {
  readonly events: OutboxEvent[] = [];
  async transaction<T>(
    cb: (e: InMemoryOutboxRepository) => Promise<T>,
  ): Promise<T> {
    const snap = this.events.map((e) => ({ ...e }));
    try {
      return await cb(this);
    } catch (err) {
      this.events.splice(0, this.events.length, ...snap);
      throw err;
    }
  }
  async insert(input: {
    eventType: OutboxEventType;
    aggregateType: OutboxAggregateType;
    aggregateId: string;
    payload: Record<string, unknown>;
    dedupeKey: string;
  }): Promise<OutboxEvent | null> {
    if (
      this.events.some(
        (e) =>
          e.eventType === input.eventType && e.dedupeKey === input.dedupeKey,
      )
    )
      return null;
    const now = new Date();
    const row: OutboxEvent = {
      id: randomUUID(),
      ...input,
      status: 'PENDING' as OutboxEventStatus,
      attempts: 0,
      availableAt: now,
      publishedAt: null,
      lastError: null,
      createdAt: now,
    };
    this.events.push(row);
    return { ...row };
  }
  async claimPending(limit: number, now: Date): Promise<OutboxEvent[]> {
    return this.events
      .filter(
        (e) =>
          e.status === 'PENDING' && e.availableAt.getTime() <= now.getTime(),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }
  async markPublished(id: string, publishedAt: Date): Promise<void> {
    const e = this.events.find((c) => c.id === id);
    if (e) {
      e.status = 'PUBLISHED';
      e.publishedAt = publishedAt;
      e.lastError = null;
    }
  }
  async markFailed(
    id: string,
    input: {
      attempts: number;
      availableAt: Date;
      lastError: string;
      status: 'PENDING' | 'FAILED';
    },
  ): Promise<void> {
    const e = this.events.find((c) => c.id === id);
    if (e) {
      e.attempts = input.attempts;
      e.availableAt = input.availableAt;
      e.lastError = input.lastError;
      e.status = input.status;
    }
  }
  async findById(id: string): Promise<OutboxEvent | null> {
    const e = this.events.find((c) => c.id === id);
    return e ? { ...e } : null;
  }
  findAll(): Promise<OutboxEvent[]> {
    return Promise.resolve(this.events.map((e) => ({ ...e })));
  }
}

export class InMemorySettlementsRepository {
  readonly settlements: Settlement[] = [];
  async transaction<T>(
    cb: (e: InMemorySettlementsRepository) => Promise<T>,
  ): Promise<T> {
    const snap = this.settlements.map((s) => ({ ...s }));
    try {
      return await cb(this);
    } catch (err) {
      this.settlements.splice(0, this.settlements.length, ...snap);
      throw err;
    }
  }
  async insert(input: {
    kind: SettlementKind;
    journalEntryId: string;
    accountId: string;
    currency: string;
    amount: string;
  }): Promise<Settlement> {
    const now = new Date();
    const row: Settlement = {
      id: randomUUID(),
      ...input,
      status: 'PENDING' as SettlementStatus,
      attempts: 0,
      externalReference: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    this.settlements.push(row);
    return { ...row };
  }
  async findById(id: string): Promise<Settlement | null> {
    const s = this.settlements.find((c) => c.id === id);
    return s ? { ...s } : null;
  }
  async findByIdForUpdate(id: string): Promise<Settlement | null> {
    return this.findById(id);
  }
  async update(
    id: string,
    input: {
      status: SettlementStatus;
      attempts?: number;
      externalReference?: string | null;
      lastError?: string | null;
      completedAt?: Date | null;
    },
  ): Promise<Settlement> {
    const s = this.settlements.find((c) => c.id === id);
    if (!s) throw new Error(`Settlement ${id} não encontrado`);
    s.status = input.status;
    if (input.attempts !== undefined) s.attempts = input.attempts;
    if (input.externalReference !== undefined)
      s.externalReference = input.externalReference;
    if (input.lastError !== undefined) s.lastError = input.lastError;
    if (input.completedAt !== undefined) s.completedAt = input.completedAt;
    s.updatedAt = new Date();
    return { ...s };
  }
  list(input: {
    status?: SettlementStatus;
    kind?: SettlementKind;
    limit: number;
    offset: number;
  }): Promise<Settlement[]> {
    return Promise.resolve(
      this.settlements
        .filter(
          (s) =>
            (!input.status || s.status === input.status) &&
            (!input.kind || s.kind === input.kind),
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(input.offset, input.offset + input.limit)
        .map((s) => ({ ...s })),
    );
  }
}

export class InMemoryReconciliationRepository {
  readonly runs: ReconciliationRun[] = [];
  constructor(
    private readonly accountsRepository?: InMemoryAccountsRepository,
  ) {}
  async transaction<T>(
    cb: (e: InMemoryReconciliationRepository) => Promise<T>,
  ): Promise<T> {
    const snap = this.runs.map((r) => ({ ...r }));
    try {
      return await cb(this);
    } catch (err) {
      this.runs.splice(0, this.runs.length, ...snap);
      throw err;
    }
  }
  distinctCurrencies(): Promise<string[]> {
    const s = new Set(
      (this.accountsRepository?.accounts ?? []).map((a) => a.currency),
    );
    return Promise.resolve([...s].sort());
  }
  async hasRunForDay(
    currency: string,
    dayStart: Date,
    dayEnd: Date,
  ): Promise<boolean> {
    return this.runs.some(
      (r) =>
        r.currency === currency &&
        r.startedAt.getTime() >= dayStart.getTime() &&
        r.startedAt.getTime() < dayEnd.getTime(),
    );
  }
  async insert(input: {
    currency: string;
    trigger: ReconciliationTrigger;
    triggeredBy: string | null;
  }): Promise<ReconciliationRun> {
    const now = new Date();
    const row: ReconciliationRun = {
      id: randomUUID(),
      ...input,
      ok: false,
      violations: [],
      startedAt: now,
      finishedAt: null,
    };
    this.runs.push(row);
    return { ...row };
  }
  async finish(
    id: string,
    input: { ok: boolean; violations: unknown[] },
  ): Promise<ReconciliationRun> {
    const r = this.runs.find((c) => c.id === id);
    if (!r) throw new Error('run não encontrado');
    r.ok = input.ok;
    r.violations = input.violations;
    r.finishedAt = new Date();
    return { ...r };
  }
  async findById(id: string): Promise<ReconciliationRun | null> {
    const r = this.runs.find((c) => c.id === id);
    return r ? { ...r } : null;
  }
  list(limit: number, offset: number): Promise<ReconciliationRun[]> {
    return Promise.resolve(
      [...this.runs]
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
        .slice(offset, offset + limit)
        .map((r) => ({ ...r })),
    );
  }
}

export class InMemoryNotificationsRepository {
  readonly notifications: UserNotification[] = [];
  async insert(input: {
    userId: string;
    type: string;
    payload: Record<string, unknown>;
  }): Promise<UserNotification | null> {
    const eventId = input.payload.eventId;
    if (
      eventId &&
      this.notifications.some(
        (n) =>
          n.userId === input.userId &&
          n.type === input.type &&
          n.payload.eventId === eventId,
      )
    )
      return null;
    const row: UserNotification = {
      id: randomUUID(),
      ...input,
      readAt: null,
      createdAt: new Date(),
    };
    this.notifications.push(row);
    return { ...row };
  }
  listByUser(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<UserNotification[]> {
    return Promise.resolve(
      this.notifications
        .filter((n) => n.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(offset, offset + limit)
        .map((n) => ({ ...n })),
    );
  }
  async markRead(id: string, userId: string): Promise<UserNotification | null> {
    const n = this.notifications.find(
      (c) => c.id === id && c.userId === userId,
    );
    if (!n) return null;
    n.readAt = new Date();
    return { ...n };
  }
}

export class InMemoryWebhooksRepository {
  readonly endpoints: WebhookEndpoint[] = [];
  readonly deliveries: WebhookDelivery[] = [];
  constructor(private readonly outbox?: InMemoryOutboxRepository) {}
  async createEndpoint(input: {
    url: string;
    secret: string;
    eventTypes: string[];
    createdBy: string;
  }): Promise<WebhookEndpoint> {
    const now = new Date();
    const row: WebhookEndpoint = {
      id: randomUUID(),
      ...input,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    this.endpoints.push(row);
    return { ...row };
  }
  listEndpoints(
    limit: number,
    offset: number,
  ): Promise<Omit<WebhookEndpoint, 'secret'>[]> {
    return Promise.resolve(
      [...this.endpoints]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(offset, offset + limit)
        .map(({ secret: _s, ...rest }) => rest),
    );
  }
  async findEndpointById(id: string): Promise<WebhookEndpoint | null> {
    const e = this.endpoints.find((c) => c.id === id);
    return e ? { ...e } : null;
  }
  findActiveEndpointsForEventType(
    eventType: string,
  ): Promise<WebhookEndpoint[]> {
    return Promise.resolve(
      this.endpoints
        .filter((e) => e.active && e.eventTypes.includes(eventType))
        .map((e) => ({ ...e })),
    );
  }
  async deactivateEndpoint(
    id: string,
  ): Promise<Omit<WebhookEndpoint, 'secret'> | null> {
    const e = this.endpoints.find((c) => c.id === id);
    if (!e) return null;
    e.active = false;
    const { secret: _s, ...rest } = e;
    return rest;
  }
  async updateEndpoint(
    id: string,
    input: { active?: boolean; eventTypes?: string[] },
  ): Promise<Omit<WebhookEndpoint, 'secret'> | null> {
    const e = this.endpoints.find((c) => c.id === id);
    if (!e) return null;
    if (input.active !== undefined) e.active = input.active;
    if (input.eventTypes !== undefined) e.eventTypes = input.eventTypes;
    const { secret: _s, ...rest } = e;
    return rest;
  }
  async createDelivery(
    endpointId: string,
    eventId: string,
  ): Promise<WebhookDelivery | null> {
    if (
      this.deliveries.some(
        (d) => d.endpointId === endpointId && d.eventId === eventId,
      )
    )
      return null;
    const row: WebhookDelivery = {
      id: randomUUID(),
      endpointId,
      eventId,
      status: 'PENDING' as WebhookDeliveryStatus,
      attempts: 0,
      lastStatusCode: null,
      lastError: null,
      deliveredAt: null,
      createdAt: new Date(),
    };
    this.deliveries.push(row);
    return { ...row };
  }
  async findDeliveryByEndpointAndEvent(
    endpointId: string,
    eventId: string,
  ): Promise<WebhookDelivery | null> {
    const d = this.deliveries.find(
      (c) => c.endpointId === endpointId && c.eventId === eventId,
    );
    return d ? { ...d } : null;
  }
  async findDeliveryById(id: string): Promise<WebhookDelivery | null> {
    const d = this.deliveries.find((c) => c.id === id);
    return d ? { ...d } : null;
  }
  async updateDelivery(
    id: string,
    input: {
      status: WebhookDeliveryStatus;
      attempts: number;
      lastStatusCode: number | null;
      lastError: string | null;
      deliveredAt: Date | null;
    },
  ): Promise<WebhookDelivery | null> {
    const d = this.deliveries.find((c) => c.id === id);
    if (!d) return null;
    Object.assign(d, input);
    return { ...d };
  }
  listDeliveries(limit: number, offset: number): Promise<WebhookDelivery[]> {
    return Promise.resolve(
      [...this.deliveries]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(offset, offset + limit)
        .map((d) => ({ ...d })),
    );
  }
  async findEventById(id: string): Promise<OutboxEvent | null> {
    return this.outbox ? this.outbox.findById(id) : null;
  }
}
