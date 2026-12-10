import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  ACTIVE_USER_STATUS,
  ADMIN_ROLE,
  CLIENT_ROLE,
  DELETED_USER_STATUS,
  DISABLED_USER_STATUS,
  PENDING_DELETION_USER_STATUS,
  users,
  type UserRole,
  type UserStatus,
} from '../../db/schema/users.schema';
import {
  ACTIVE_ACCOUNT_STATUS,
  INACTIVE_ACCOUNT_STATUS,
  accounts,
  type AccountStatus,
} from '../../db/schema/accounts.schema';
import { parseDecimalToScaledBigInt } from '../../accounts/utils/decimal-amount.util';

export const publicUserColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  role: users.role,
  status: users.status,
  createdAt: users.createdAt,
};

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export type DbExecutor =
  NodePgDatabase | Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

export interface CreateUserRecordInput {
  name: string;
  email: string;
  passwordHash: string;
  role?: UserRole;
}

export interface UpdateUserRecordInput {
  name?: string;
  email?: string;
  passwordHash?: string;
  passwordChangedAt?: Date;
  role?: UserRole;
  status?: UserStatus;
  deletionScheduledAt?: Date | null;
  deletedAt?: Date | null;
}

export interface UserAccountSummary {
  id: string;
  currency: string;
  balance: string;
  lockedBalance: string;
}

export interface PurgeResult {
  purged: string[];
  skipped: string[];
}

@Injectable()
export class UsersRepository {
  private readonly logger = new Logger(UsersRepository.name);

  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  transaction<T>(callback: (tx: DbExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(callback);
  }

  findAll(limit = DEFAULT_PAGE_SIZE, offset = 0) {
    return this.db
      .select(publicUserColumns)
      .from(users)
      .orderBy(asc(users.createdAt))
      .limit(limit)
      .offset(offset);
  }

  async findById(id: string, executor: DbExecutor = this.db) {
    const [user] = await executor
      .select(publicUserColumns)
      .from(users)
      .where(eq(users.id, id));

    return user ?? null;
  }

  async findByIdWithHash(id: string, executor: DbExecutor = this.db) {
    const [user] = await executor.select().from(users).where(eq(users.id, id));

    return user ?? null;
  }

  /**
   * Minimal projection used by JwtAuthGuard to validate the token's `iat`
   * against the last password change without exposing the password hash.
   */
  async findByIdForAuth(id: string, executor: DbExecutor = this.db) {
    const [user] = await executor
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        status: users.status,
        passwordChangedAt: users.passwordChangedAt,
      })
      .from(users)
      .where(eq(users.id, id));

    return user ?? null;
  }

  async findByEmailWithHash(email: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email));

    return user ?? null;
  }

  /**
   * "System actor" used by automated jobs that must fill `created_by` on
   * ledger/reserve/audit rows: the first active administrator (created_at order).
   */
  async findFirstActiveAdminId(
    executor: DbExecutor = this.db,
  ): Promise<string | null> {
    const [admin] = await executor
      .select({ id: users.id })
      .from(users)
      .where(
        and(eq(users.role, ADMIN_ROLE), eq(users.status, ACTIVE_USER_STATUS)),
      )
      .orderBy(asc(users.createdAt), asc(users.id))
      .limit(1);

    return admin?.id ?? null;
  }

  async create(data: CreateUserRecordInput) {
    const [created] = await this.db
      .insert(users)
      .values({
        name: data.name,
        email: data.email,
        passwordHash: data.passwordHash,
        role: data.role ?? CLIENT_ROLE,
      })
      .returning(publicUserColumns);

    return created;
  }

  async update(id: string, data: UpdateUserRecordInput) {
    return this.updateWithExecutor(id, data, this.db);
  }

  private async updateWithExecutor(
    id: string,
    data: UpdateUserRecordInput,
    executor: DbExecutor,
  ) {
    const [updated] = await executor
      .update(users)
      .set(data)
      .where(eq(users.id, id))
      .returning(publicUserColumns);

    return updated ?? null;
  }

  private async updateAccountsStatus(
    userId: string,
    status: AccountStatus,
    executor: DbExecutor,
  ) {
    await executor
      .update(accounts)
      .set({ status, updatedAt: sql`now()` })
      .where(eq(accounts.userId, userId));
  }

  /**
   * Locks every account owned by the user in deterministic UUID order before
   * mutating balances/status in the same transaction.
   */
  private async lockUserAccounts(
    userId: string,
    executor: DbExecutor,
  ): Promise<UserAccountSummary[]> {
    return executor
      .select({
        id: accounts.id,
        currency: accounts.currency,
        balance: accounts.balance,
        lockedBalance: accounts.lockedBalance,
      })
      .from(accounts)
      .where(eq(accounts.userId, userId))
      .orderBy(asc(accounts.id))
      .for('update');
  }

  private nonZeroAccounts(
    userAccounts: UserAccountSummary[],
  ): UserAccountSummary[] {
    return userAccounts.filter(
      (account) =>
        parseDecimalToScaledBigInt(account.balance) !== 0n ||
        parseDecimalToScaledBigInt(account.lockedBalance) !== 0n,
    );
  }

  /**
   * Deactivates a user and all of their accounts atomically. When the target is
   * an active administrator it refuses to leave the system without any active
   * admin. All admin rows are locked in UUID order first, so two admins trying
   * to deactivate each other serialize instead of racing to zero.
   */
  async deactivate(id: string) {
    return this.db.transaction(async (tx) => {
      // Lock every admin row in UUID order first. Two admins deactivating each
      // other therefore serialize, and the loser sees the committed status of
      // the winner before counting the remaining active admins.
      const admins = await tx
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.role, ADMIN_ROLE))
        .orderBy(asc(users.id))
        .for('update');

      const target = admins.find((admin) => admin.id === id);
      if (target && target.status === ACTIVE_USER_STATUS) {
        const activeAdmins = admins.filter(
          (admin) => admin.status === ACTIVE_USER_STATUS,
        ).length;
        if (activeAdmins <= 1) {
          throw new ConflictException(
            'Não é possível desativar o último administrador ativo',
          );
        }
      }

      const updated = await this.updateWithExecutor(
        id,
        { status: DISABLED_USER_STATUS },
        tx,
      );
      if (!updated) {
        return null;
      }
      await this.updateAccountsStatus(id, INACTIVE_ACCOUNT_STATUS, tx);
      return updated;
    });
  }

  /**
   * Reactivates a user (clearing any deletion schedule) and their accounts.
   */
  async reactivate(id: string) {
    return this.db.transaction(async (tx) => {
      const updated = await this.updateWithExecutor(
        id,
        {
          status: ACTIVE_USER_STATUS,
          deletionScheduledAt: null,
          deletedAt: null,
        },
        tx,
      );
      if (!updated) {
        return null;
      }
      await this.updateAccountsStatus(id, ACTIVE_ACCOUNT_STATUS, tx);
      return updated;
    });
  }

  /**
   * Schedules the account for deletion and freezes all of its accounts in the
   * same transaction. The operation is only allowed when every account has a
   * zero balance and zero locked balance.
   */
  async requestDeletion(id: string, deletionScheduledAt: Date) {
    return this.db.transaction((tx) =>
      this.requestDeletionInTransaction(id, deletionScheduledAt, tx),
    );
  }

  /**
   * Same as `requestDeletion`, but participates in the caller's transaction so
   * the `user.deletion_requested` outbox event commits atomically with it.
   */
  async requestDeletionInTransaction(
    id: string,
    deletionScheduledAt: Date,
    tx: DbExecutor,
  ) {
    const [lockedUser] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, id))
      .for('update');

    if (!lockedUser) {
      return null;
    }

    const userAccounts = await this.lockUserAccounts(id, tx);
    const withBalance = this.nonZeroAccounts(userAccounts);
    if (withBalance.length > 0) {
      throw new ConflictException({
        message: 'Transfira todo o saldo antes de excluir a conta',
        accounts: withBalance,
      });
    }

    await this.updateAccountsStatus(id, INACTIVE_ACCOUNT_STATUS, tx);
    return this.updateWithExecutor(
      id,
      { status: PENDING_DELETION_USER_STATUS, deletionScheduledAt },
      tx,
    );
  }

  /**
   * Anonymizes every user whose grace period has elapsed. Balance is
   * revalidated inside the transaction; users that still hold funds are
   * skipped (and logged) instead of being anonymized.
   *
   * @param now simulated clock, injectable for tests
   * @param unusablePasswordHash pre-hashed random value stored in place of the
   *   original password hash
   */
  async purgeExpiredDeletions(
    now: Date,
    unusablePasswordHash: string,
  ): Promise<PurgeResult> {
    return this.db.transaction(async (tx) => {
      const expired = await tx
        .select()
        .from(users)
        .where(
          and(
            eq(users.status, PENDING_DELETION_USER_STATUS),
            lte(users.deletionScheduledAt, now),
          ),
        )
        .orderBy(asc(users.id))
        .for('update');

      const purged: string[] = [];
      const skipped: string[] = [];

      for (const user of expired) {
        // Re-lock accounts in UUID order to avoid racing with a transfer that
        // could otherwise move funds after the balance check.
        const userAccounts = await this.lockUserAccounts(user.id, tx);
        if (this.nonZeroAccounts(userAccounts).length > 0) {
          skipped.push(user.id);
          this.logger.warn(
            `Usuário ${user.id} não foi anonimizado: ainda possui saldo.`,
          );
          continue;
        }

        await this.updateWithExecutor(
          user.id,
          {
            name: 'Usuário removido',
            email: `deleted+${user.id}@moeda.invalid`,
            passwordHash: unusablePasswordHash,
            status: DELETED_USER_STATUS,
            deletionScheduledAt: null,
            deletedAt: now,
          },
          tx,
        );
        purged.push(user.id);
      }

      return { purged, skipped };
    });
  }
}
