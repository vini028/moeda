import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  Account,
  AccountsRepository,
  DbExecutor,
  InternalAccountType,
} from './repository/accounts.repository';
import { LedgerService } from '../ledger/ledger.service';
import { CreateAccountDto } from './dto/create-account.dto';
import {
  CreditAccountDto,
  DebitAccountDto,
} from './dto/balance-operation.dto';
import { TransferAccountDto } from './dto/transfer-account.dto';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from './utils/decimal-amount.util';

export interface HoldOperationDto {
  amount: string;
  description?: string;
}

@Injectable()
export class AccountsService {
  constructor(
    private readonly accountsRepository: AccountsRepository,
    private readonly ledgerService: LedgerService,
  ) {}

  async create(currentUserId: string, data: CreateAccountDto) {
    try {
      return await this.accountsRepository.create({
        userId: currentUserId,
        currency: data.currency,
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string; cause?: { code?: string } };
      if (pgErr?.code === '23505' || pgErr?.cause?.code === '23505') {
        throw new ConflictException(
          'Conta já existente para este usuário e moeda',
        );
      }
      throw err;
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
    if (account.type !== 'USER' || account.userId !== currentUserId) {
      throw new ForbiddenException(
        'Você não tem permissão para acessar esta conta',
      );
    }
    return account;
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
    currentUserId: string | null,
  ): Account {
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.type !== 'USER' || !account.userId) {
      throw new BadRequestException(`Conta ${accountId} não é uma conta de usuário`);
    }
    if (currentUserId !== null && account.userId !== currentUserId) {
      throw new ForbiddenException(
        'Você não tem permissão para operar esta conta',
      );
    }
    if (account.status !== 'ACTIVE') {
      throw new BadRequestException(`Conta ${account.id} não está ativa`);
    }
    return account;
  }

  private requireLockedAccount(
    lockedById: Map<string, Account>,
    accountId: string,
  ): Account {
    const account = lockedById.get(accountId);
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    return account;
  }

  private async ensureInternalAccountId(
    type: InternalAccountType,
    currency: string,
    executor: DbExecutor,
  ): Promise<string> {
    const account = await this.accountsRepository.ensureInternalAccount(
      type,
      currency,
      executor,
    );

    if (!account) {
      throw new InternalServerErrorException(
        `Não foi possível garantir a conta interna ${type} para ${currency}`,
      );
    }

    return account.id;
  }

  /**
   * Locks every involved account with SELECT ... FOR UPDATE in deterministic
   * UUID order. Must be called after all internal accounts were ensured so the
   * full set of IDs is known before any row lock is taken.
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

  async credit(
    accountId: string,
    currentUserId: string,
    dto: CreditAccountDto,
  ) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException('Valor de crédito deve ser maior que zero');
    }

    return this.accountsRepository.transaction(async (tx) => {
      const snapshot = await this.accountsRepository.findById(accountId, tx);
      if (!snapshot) {
        throw new NotFoundException(`Conta ${accountId} não encontrada`);
      }

      const systemAccountId = await this.ensureInternalAccountId(
        'SYSTEM',
        snapshot.currency,
        tx,
      );

      const locked = await this.lockAccountsById(
        [accountId, systemAccountId],
        tx,
      );
      const account = this.requireActiveUserAccount(
        locked.get(accountId),
        accountId,
        currentUserId,
      );
      const systemAccount = this.requireLockedAccount(locked, systemAccountId);

      const currentBalance = parseDecimalToScaledBigInt(account.balance);
      const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);
      const systemBalance = parseDecimalToScaledBigInt(systemAccount.balance);
      const formattedAmount = formatScaledBigIntToDecimal(delta);

      const nextBalance = currentBalance + delta;
      const nextSystemBalance = systemBalance - delta;

      const updated = await this.updateAccountBalances(
        account,
        nextBalance,
        lockedBalance,
        tx,
      );
      await this.updateAccountBalances(
        systemAccount,
        nextSystemBalance,
        parseDecimalToScaledBigInt(systemAccount.lockedBalance),
        tx,
      );

      const { entry, postings } = await this.ledgerService.recordEntry(
        {
          description: dto.description ?? `Crédito na conta ${account.id}`,
          type: 'credit',
          legs: [
            {
              accountId: systemAccount.id,
              amount: formattedAmount,
              type: 'debit',
            },
            {
              accountId: account.id,
              amount: formattedAmount,
              type: 'credit',
            },
          ],
        },
        tx,
      );

      return {
        account: updated,
        availableBalance: formatScaledBigIntToDecimal(
          nextBalance - lockedBalance,
        ),
        journalEntry: entry,
        postings,
      };
    });
  }

  async debit(accountId: string, currentUserId: string, dto: DebitAccountDto) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException('Valor de débito deve ser maior que zero');
    }

    return this.accountsRepository.transaction(async (tx) => {
      const snapshot = await this.accountsRepository.findById(accountId, tx);
      if (!snapshot) {
        throw new NotFoundException(`Conta ${accountId} não encontrada`);
      }

      const systemAccountId = await this.ensureInternalAccountId(
        'SYSTEM',
        snapshot.currency,
        tx,
      );

      const locked = await this.lockAccountsById(
        [accountId, systemAccountId],
        tx,
      );
      const account = this.requireActiveUserAccount(
        locked.get(accountId),
        accountId,
        currentUserId,
      );
      const systemAccount = this.requireLockedAccount(locked, systemAccountId);

      const currentBalance = parseDecimalToScaledBigInt(account.balance);
      const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);
      const systemBalance = parseDecimalToScaledBigInt(systemAccount.balance);

      this.ensureAvailable(
        currentBalance,
        lockedBalance,
        delta,
        'Saldo disponível insuficiente para débito',
      );

      const nextBalance = currentBalance - delta;
      if (nextBalance < 0n) {
        throw new BadRequestException('Saldo não pode ficar negativo');
      }

      const formattedAmount = formatScaledBigIntToDecimal(delta);
      const nextSystemBalance = systemBalance + delta;

      const updated = await this.updateAccountBalances(
        account,
        nextBalance,
        lockedBalance,
        tx,
      );
      await this.updateAccountBalances(
        systemAccount,
        nextSystemBalance,
        parseDecimalToScaledBigInt(systemAccount.lockedBalance),
        tx,
      );

      const { entry, postings } = await this.ledgerService.recordEntry(
        {
          description: dto.description ?? `Débito na conta ${account.id}`,
          type: 'debit',
          legs: [
            {
              accountId: account.id,
              amount: formattedAmount,
              type: 'debit',
            },
            {
              accountId: systemAccount.id,
              amount: formattedAmount,
              type: 'credit',
            },
          ],
        },
        tx,
      );

      return {
        account: updated,
        availableBalance: formatScaledBigIntToDecimal(
          nextBalance - lockedBalance,
        ),
        journalEntry: entry,
        postings,
      };
    });
  }

  async transfer(
    sourceAccountId: string,
    currentUserId: string,
    dto: TransferAccountDto,
  ) {
    if (sourceAccountId === dto.targetAccountId) {
      throw new BadRequestException(
        'Conta de origem e destino devem ser diferentes',
      );
    }

    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException(
        'Valor de transferência deve ser maior que zero',
      );
    }

    return this.accountsRepository.transaction(async (tx) => {
      const locked = await this.lockAccountsById(
        [sourceAccountId, dto.targetAccountId],
        tx,
      );

      const sourceAccount = this.requireActiveUserAccount(
        locked.get(sourceAccountId),
        sourceAccountId,
        currentUserId,
      );
      const targetAccount = this.requireActiveUserAccount(
        locked.get(dto.targetAccountId),
        dto.targetAccountId,
        null,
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
        throw new BadRequestException('Operação resultaria em saldo negativo');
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
          type: 'transfer',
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

      return {
        sourceAccount: updatedSource,
        targetAccount: updatedTarget,
        journalEntry: entry,
        postings,
      };
    });
  }

  async hold(
    accountId: string,
    currentUserId: string,
    dto: HoldOperationDto,
  ) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException('Valor de bloqueio deve ser maior que zero');
    }

    return this.accountsRepository.transaction(async (tx) => {
      const snapshot = await this.accountsRepository.findById(accountId, tx);
      if (!snapshot) {
        throw new NotFoundException(`Conta ${accountId} não encontrada`);
      }

      const escrowAccountId = await this.ensureInternalAccountId(
        'ESCROW',
        snapshot.currency,
        tx,
      );

      const locked = await this.lockAccountsById(
        [accountId, escrowAccountId],
        tx,
      );
      const account = this.requireActiveUserAccount(
        locked.get(accountId),
        accountId,
        currentUserId,
      );
      const escrowAccount = this.requireLockedAccount(locked, escrowAccountId);

      const totalBalance = parseDecimalToScaledBigInt(account.balance);
      const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);

      this.ensureAvailable(
        totalBalance,
        lockedBalance,
        delta,
        'Saldo disponível insuficiente para bloqueio',
      );

      const nextLocked = lockedBalance + delta;
      const nextEscrowBalance =
        parseDecimalToScaledBigInt(escrowAccount.balance) + delta;
      const formattedAmount = formatScaledBigIntToDecimal(delta);

      const updated = await this.updateAccountBalances(
        account,
        totalBalance,
        nextLocked,
        tx,
      );
      await this.updateAccountBalances(
        escrowAccount,
        nextEscrowBalance,
        parseDecimalToScaledBigInt(escrowAccount.lockedBalance),
        tx,
      );

      const { entry, postings } = await this.ledgerService.recordEntry(
        {
          description:
            dto.description ?? `Bloqueio (hold) na conta ${account.id}`,
          type: 'hold',
          legs: [
            {
              accountId: account.id,
              amount: formattedAmount,
              type: 'debit',
            },
            {
              accountId: escrowAccount.id,
              amount: formattedAmount,
              type: 'credit',
            },
          ],
        },
        tx,
      );

      return {
        account: updated,
        availableBalance: formatScaledBigIntToDecimal(totalBalance - nextLocked),
        journalEntry: entry,
        postings,
      };
    });
  }

  async release(
    accountId: string,
    currentUserId: string,
    dto: HoldOperationDto,
  ) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException(
        'Valor de liberação deve ser maior que zero',
      );
    }

    return this.accountsRepository.transaction(async (tx) => {
      const snapshot = await this.accountsRepository.findById(accountId, tx);
      if (!snapshot) {
        throw new NotFoundException(`Conta ${accountId} não encontrada`);
      }

      const escrowAccountId = await this.ensureInternalAccountId(
        'ESCROW',
        snapshot.currency,
        tx,
      );

      const locked = await this.lockAccountsById(
        [accountId, escrowAccountId],
        tx,
      );
      const account = this.requireActiveUserAccount(
        locked.get(accountId),
        accountId,
        currentUserId,
      );
      const escrowAccount = this.requireLockedAccount(locked, escrowAccountId);

      const totalBalance = parseDecimalToScaledBigInt(account.balance);
      const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);

      if (lockedBalance < delta) {
        throw new BadRequestException(
          'Saldo bloqueado insuficiente para liberação',
        );
      }

      const nextLocked = lockedBalance - delta;
      const nextEscrowBalance =
        parseDecimalToScaledBigInt(escrowAccount.balance) - delta;
      const formattedAmount = formatScaledBigIntToDecimal(delta);

      const updated = await this.updateAccountBalances(
        account,
        totalBalance,
        nextLocked,
        tx,
      );
      await this.updateAccountBalances(
        escrowAccount,
        nextEscrowBalance,
        parseDecimalToScaledBigInt(escrowAccount.lockedBalance),
        tx,
      );

      const { entry, postings } = await this.ledgerService.recordEntry(
        {
          description:
            dto.description ?? `Liberação (release) na conta ${account.id}`,
          type: 'release',
          legs: [
            {
              accountId: escrowAccount.id,
              amount: formattedAmount,
              type: 'debit',
            },
            {
              accountId: account.id,
              amount: formattedAmount,
              type: 'credit',
            },
          ],
        },
        tx,
      );

      return {
        account: updated,
        availableBalance: formatScaledBigIntToDecimal(totalBalance - nextLocked),
        journalEntry: entry,
        postings,
      };
    });
  }

  async capture(
    accountId: string,
    currentUserId: string,
    dto: HoldOperationDto,
  ) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException('Valor de captura deve ser maior que zero');
    }

    return this.accountsRepository.transaction(async (tx) => {
      const snapshot = await this.accountsRepository.findById(accountId, tx);
      if (!snapshot) {
        throw new NotFoundException(`Conta ${accountId} não encontrada`);
      }

      const escrowAccountId = await this.ensureInternalAccountId(
        'ESCROW',
        snapshot.currency,
        tx,
      );
      const systemAccountId = await this.ensureInternalAccountId(
        'SYSTEM',
        snapshot.currency,
        tx,
      );

      const locked = await this.lockAccountsById(
        [accountId, escrowAccountId, systemAccountId],
        tx,
      );
      const account = this.requireActiveUserAccount(
        locked.get(accountId),
        accountId,
        currentUserId,
      );
      const escrowAccount = this.requireLockedAccount(locked, escrowAccountId);
      const systemAccount = this.requireLockedAccount(locked, systemAccountId);

      const totalBalance = parseDecimalToScaledBigInt(account.balance);
      const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);

      if (lockedBalance < delta) {
        throw new BadRequestException(
          'Saldo bloqueado insuficiente para captura',
        );
      }
      if (totalBalance < delta) {
        throw new BadRequestException('Saldo total insuficiente para captura');
      }

      const nextLocked = lockedBalance - delta;
      const nextTotal = totalBalance - delta;
      const nextEscrowBalance =
        parseDecimalToScaledBigInt(escrowAccount.balance) - delta;
      const nextSystemBalance =
        parseDecimalToScaledBigInt(systemAccount.balance) + delta;
      const formattedAmount = formatScaledBigIntToDecimal(delta);

      const updated = await this.updateAccountBalances(
        account,
        nextTotal,
        nextLocked,
        tx,
      );
      await this.updateAccountBalances(
        escrowAccount,
        nextEscrowBalance,
        parseDecimalToScaledBigInt(escrowAccount.lockedBalance),
        tx,
      );
      await this.updateAccountBalances(
        systemAccount,
        nextSystemBalance,
        parseDecimalToScaledBigInt(systemAccount.lockedBalance),
        tx,
      );

      const { entry, postings } = await this.ledgerService.recordEntry(
        {
          description:
            dto.description ?? `Captura (capture) na conta ${account.id}`,
          type: 'capture',
          legs: [
            {
              accountId: escrowAccount.id,
              amount: formattedAmount,
              type: 'debit',
            },
            {
              accountId: systemAccount.id,
              amount: formattedAmount,
              type: 'credit',
            },
          ],
        },
        tx,
      );

      return {
        account: updated,
        availableBalance: formatScaledBigIntToDecimal(nextTotal - nextLocked),
        journalEntry: entry,
        postings,
      };
    });
  }
}
