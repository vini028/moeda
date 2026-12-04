import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountsRepository, DbExecutor } from './repository/accounts.repository';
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

interface AccountRecord {
  id: string;
  userId: string;
  currency: string;
  balance: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class AccountsService {
  constructor(private readonly accountsRepository: AccountsRepository) {}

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
    if (account.userId !== currentUserId) {
      throw new ForbiddenException(
        'Você não tem permissão para acessar esta conta',
      );
    }
    return account;
  }

  async getBalanceForUser(accountId: string, currentUserId: string) {
    const account = await this.findOneForUser(accountId, currentUserId);
    return {
      accountId: account.id,
      userId: account.userId,
      currency: account.currency,
      balance: account.balance,
      status: account.status,
    };
  }

  private ensureActiveAccount(
    account: Pick<AccountRecord, 'id' | 'userId' | 'status'>,
    currentUserId: string,
    checkOwner: boolean,
  ) {
    if (checkOwner && account.userId !== currentUserId) {
      throw new ForbiddenException(
        'Você não tem permissão para operar esta conta',
      );
    }
    if (account.status !== 'ACTIVE') {
      throw new BadRequestException(`Conta ${account.id} não está ativa`);
    }
  }

  private async lockAccount(
    accountId: string,
    executor: DbExecutor,
  ): Promise<AccountRecord> {
    const account = await this.accountsRepository.findByIdForUpdate(
      accountId,
      executor,
    );
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    return account;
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

    return this.accountsRepository.transaction(async (tx: DbExecutor) => {
      const account = await this.lockAccount(accountId, tx);
      this.ensureActiveAccount(account, currentUserId, true);

      const currentBalance = parseDecimalToScaledBigInt(account.balance);
      const nextBalance = currentBalance + delta;
      if (nextBalance < 0n) {
        throw new BadRequestException('Saldo não pode ficar negativo');
      }

      const updated = await this.accountsRepository.updateBalance(
        account.id,
        formatScaledBigIntToDecimal(nextBalance),
        tx,
      );

      return {
        account: updated,
        description: dto.description ?? null,
      };
    });
  }

  async debit(
    accountId: string,
    currentUserId: string,
    dto: DebitAccountDto,
  ) {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new BadRequestException('Valor de débito deve ser maior que zero');
    }

    return this.accountsRepository.transaction(async (tx: DbExecutor) => {
      const account = await this.lockAccount(accountId, tx);
      this.ensureActiveAccount(account, currentUserId, true);

      const currentBalance = parseDecimalToScaledBigInt(account.balance);
      if (currentBalance < delta) {
        throw new BadRequestException('Saldo insuficiente para débito');
      }

      const nextBalance = currentBalance - delta;
      if (nextBalance < 0n) {
        throw new BadRequestException('Saldo não pode ficar negativo');
      }

      const updated = await this.accountsRepository.updateBalance(
        account.id,
        formatScaledBigIntToDecimal(nextBalance),
        tx,
      );

      return {
        account: updated,
        description: dto.description ?? null,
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

    return this.accountsRepository.transaction(async (tx: DbExecutor) => {
      // Ordem determinística dos UUIDs reduz risco de deadlock em transferências cruzadas (A -> B e B -> A)
      const [firstId, secondId] = [sourceAccountId, dto.targetAccountId].sort();
      const firstAccount = await this.lockAccount(firstId, tx);
      const secondAccount = await this.lockAccount(secondId, tx);

      const sourceAccount =
        firstAccount.id === sourceAccountId ? firstAccount : secondAccount;
      const targetAccount =
        firstAccount.id === dto.targetAccountId ? firstAccount : secondAccount;

      this.ensureActiveAccount(sourceAccount, currentUserId, true);
      this.ensureActiveAccount(targetAccount, currentUserId, false);

      if (sourceAccount.currency !== targetAccount.currency) {
        throw new BadRequestException(
          'Moeda da conta de origem é incompatível com a conta de destino',
        );
      }

      const sourceBalance = parseDecimalToScaledBigInt(sourceAccount.balance);
      if (sourceBalance < delta) {
        throw new BadRequestException('Saldo insuficiente para transferência');
      }

      const nextSourceBalance = sourceBalance - delta;
      const nextTargetBalance =
        parseDecimalToScaledBigInt(targetAccount.balance) + delta;

      if (nextSourceBalance < 0n || nextTargetBalance < 0n) {
        throw new BadRequestException('Operação resultaria em saldo negativo');
      }

      const updatedSource = await this.accountsRepository.updateBalance(
        sourceAccount.id,
        formatScaledBigIntToDecimal(nextSourceBalance),
        tx,
      );
      const updatedTarget = await this.accountsRepository.updateBalance(
        targetAccount.id,
        formatScaledBigIntToDecimal(nextTargetBalance),
        tx,
      );

      return {
        sourceAccount: updatedSource,
        targetAccount: updatedTarget,
        description: dto.description ?? null,
      };
    });
  }
}