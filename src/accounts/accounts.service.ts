import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Account,
  AccountsRepository,
  DbExecutor,
} from './repository/accounts.repository';
import { LedgerService } from '../ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { CreateAccountDto } from './dto/create-account.dto';
import { TransferAccountDto } from './dto/transfer-account.dto';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from './utils/decimal-amount.util';
import { mapPgError } from '../common/errors/pg-error.util';
import {
  IdempotencyService,
  IdempotentResult,
  RunIdempotentInput,
} from '../common/idempotency/idempotency.service';

/**
 * Sign convention of the double-entry ledger:
 *   - a `credit` posting increases the account balance (+amount);
 *   - a `debit` posting decreases the account balance (-amount).
 *
 * The SYSTEM account represents net issuance and can therefore be <= 0 (it is
 * the counterpart of user balances). ESCROW must never be negative.
 *
 * Global invariant across ALL accounts of a currency:
 *   Σ(balance − locked_balance) = 0
 * Internal accounts never lock funds, so the summed available balance of every
 * account (USER + SYSTEM + ESCROW) is always zero.
 */
export interface TransferResult {
  sourceAccount: Account;
  targetAccount: Account;
  journalEntry: unknown;
  postings: unknown;
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly accountsRepository: AccountsRepository,
    private readonly ledgerService: LedgerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly outbox: OutboxService,
  ) {}

  async create(currentUserId: string, data: CreateAccountDto) {
    try {
      return await this.accountsRepository.create({
        userId: currentUserId,
        currency: data.currency.trim().toUpperCase(),
      });
    } catch (err: unknown) {
      mapPgError(err, 'account');
    }
  }

  findMine(currentUserId: string) {
    return this.accountsRepository.findByUserId(currentUserId);
  }

  async findOneForUser(accountId: string, currentUserId: string) {
    const account = await this.accountsRepository.findById(accountId);
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.type !== 'USER' || !account.userId) {
      throw new BadRequestException(
        `Conta ${accountId} não é uma conta de usuário`,
      );
    }
    if (account.userId !== currentUserId) {
      // Same response as a non-existent id: avoids account enumeration.
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    return account;
  }

  async getSystemSummary(currency: string) {
    const systemAccount = await this.accountsRepository.findInternalAccount(
      'SYSTEM',
      currency,
    );

    const balance = systemAccount?.balance ?? '0.00000000';
    return {
      currency,
      systemBalance: balance,
      // Net issuance is the mirror of the SYSTEM liability balance.
      netIssuance: formatScaledBigIntToDecimal(
        -parseDecimalToScaledBigInt(balance),
      ),
    };
  }

  async getBalanceForUser(accountId: string, currentUserId: string) {
    const account = await this.findOneForUser(accountId, currentUserId);
    const total = parseDecimalToScaledBigInt(account.balance);
    const locked = parseDecimalToScaledBigInt(account.lockedBalance);
    const available = total - locked;

    return {
      accountId: account.id,
      userId: account.userId,
      currency: account.currency,
      balance: account.balance,
      lockedBalance: account.lockedBalance,
      availableBalance: formatScaledBigIntToDecimal(available),
      status: account.status,
    };
  }

  private requireActiveUserAccount(
    account: Account | undefined,
    accountId: string,
    options: { ownerId?: string } = {},
  ): Account {
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.type !== 'USER' || !account.userId) {
      throw new BadRequestException(
        `Conta ${accountId} não é uma conta de usuário`,
      );
    }
    if (options.ownerId !== undefined && account.userId !== options.ownerId) {
      // Reading/transferring from someone else's account looks like a missing
      // account, preventing enumeration of foreign account ids.
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.status !== 'ACTIVE') {
      throw new BadRequestException(`Conta ${account.id} não está ativa`);
    }
    return account;
  }

  /**
   * Locks every involved account with SELECT ... FOR UPDATE in deterministic
   * UUID order. Must be called before any balance is read for mutation.
   */
  private async lockAccountsById(
    ids: string[],
    executor: DbExecutor,
  ): Promise<Map<string, Account>> {
    const lockedAccounts = await this.accountsRepository.lockAccounts(
      ids,
      executor,
    );

    if (lockedAccounts.length !== new Set(ids).size) {
      const found = new Set(lockedAccounts.map((account) => account.id));
      const missing = ids.find((id) => !found.has(id));
      throw new NotFoundException(`Conta ${missing} não encontrada`);
    }

    return new Map(
      lockedAccounts.map((account) => [account.id, account] as const),
    );
  }

  private ensureAvailable(
    balance: bigint,
    lockedBalance: bigint,
    amount: bigint,
    message: string,
  ) {
    if (balance - lockedBalance < amount) {
      throw new BadRequestException(message);
    }
  }

  private async updateAccountBalances(
    account: Account,
    nextBalance: bigint,
    nextLockedBalance: bigint,
    executor: DbExecutor,
  ) {
    return this.accountsRepository.updateBalances(
      account.id,
      {
        balance: formatScaledBigIntToDecimal(nextBalance),
        lockedBalance: formatScaledBigIntToDecimal(nextLockedBalance),
      },
      executor,
    );
  }

  /** Applies the shared PostgreSQL error mapping to the idempotent operation. */
  private async runIdempotent<T>(
    input: RunIdempotentInput,
    work: (tx: DbExecutor) => Promise<{ status: number; body: T }>,
  ): Promise<IdempotentResult<T>> {
    try {
      return await this.idempotencyService.run(input, work);
    } catch (error) {
      mapPgError(error);
    }
  }

  async transfer(
    sourceAccountId: string,
    currentUserId: string,
    key: string,
    dto: TransferAccountDto,
  ): Promise<IdempotentResult<TransferResult>> {
    if (sourceAccountId === dto.targetAccountId) {
      throw new BadRequestException(
        'Conta de origem e destino devem ser diferentes',
      );
    }

    return this.runIdempotent(
      {
        actorId: currentUserId,
        operation: 'accounts:transfer',
        key,
        payload: { sourceAccountId, ...dto },
      },
      async (tx) => {
        const delta = parseDecimalToScaledBigInt(dto.amount);
        if (delta <= 0n) {
          throw new BadRequestException(
            'Valor de transferência deve ser maior que zero',
          );
        }

        // Lock order: idempotency (outer) → (no reserve) → (no hold) →
        // accounts by ascending UUID.
        const locked = await this.lockAccountsById(
          [sourceAccountId, dto.targetAccountId],
          tx,
        );

        const sourceAccount = this.requireActiveUserAccount(
          locked.get(sourceAccountId),
          sourceAccountId,
          { ownerId: currentUserId },
        );
        const targetAccount = this.requireActiveUserAccount(
          locked.get(dto.targetAccountId),
          dto.targetAccountId,
        );

        if (sourceAccount.currency !== targetAccount.currency) {
          throw new BadRequestException(
            'Moeda da conta de origem é incompatível com a conta de destino',
          );
        }

        const sourceBalance = parseDecimalToScaledBigInt(sourceAccount.balance);
        const sourceLocked = parseDecimalToScaledBigInt(
          sourceAccount.lockedBalance,
        );

        this.ensureAvailable(
          sourceBalance,
          sourceLocked,
          delta,
          'Saldo disponível insuficiente para transferência',
        );

        const nextSourceBalance = sourceBalance - delta;
        if (nextSourceBalance < 0n) {
          throw new BadRequestException(
            'Operação resultaria em saldo negativo',
          );
        }

        const nextTargetBalance =
          parseDecimalToScaledBigInt(targetAccount.balance) + delta;
        const formattedAmount = formatScaledBigIntToDecimal(delta);

        const updatedSource = await this.updateAccountBalances(
          sourceAccount,
          nextSourceBalance,
          sourceLocked,
          tx,
        );
        const updatedTarget = await this.updateAccountBalances(
          targetAccount,
          nextTargetBalance,
          parseDecimalToScaledBigInt(targetAccount.lockedBalance),
          tx,
        );

        const { entry, postings } = await this.ledgerService.recordEntry(
          {
            description:
              dto.description ??
              `Transferência de ${sourceAccount.id} para ${targetAccount.id}`,
            createdBy: currentUserId,
            type: 'transfer',
            idempotencyKey: key,
            legs: [
              {
                accountId: sourceAccount.id,
                amount: formattedAmount,
                type: 'debit',
              },
              {
                accountId: targetAccount.id,
                amount: formattedAmount,
                type: 'credit',
              },
            ],
          },
          tx,
        );

        await this.outbox.record(
          {
            eventType: 'transfer.completed',
            aggregateType: 'journal_entry',
            aggregateId: entry.id,
            dedupeKey: entry.id,
            payload: {
              journalEntryId: entry.id,
              sourceAccountId: sourceAccount.id,
              targetAccountId: targetAccount.id,
              sourceUserId: sourceAccount.userId,
              targetUserId: targetAccount.userId,
              currency: sourceAccount.currency,
              amount: formattedAmount,
            },
          },
          tx,
        );

        return {
          status: 200,
          body: {
            sourceAccount: updatedSource!,
            targetAccount: updatedTarget!,
            journalEntry: entry,
            postings,
          },
        };
      },
    );
  }
}
