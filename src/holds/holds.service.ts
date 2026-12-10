import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  Account,
  AccountsRepository,
} from '../accounts/repository/accounts.repository';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from '../accounts/utils/decimal-amount.util';
import {
  IdempotencyService,
  IdempotentResult,
  RunIdempotentInput,
} from '../common/idempotency/idempotency.service';
import { mapPgError } from '../common/errors/pg-error.util';
import { DbExecutor } from '../db/db-executor';
import { ACTIVE_HOLD_STATUS, Hold } from '../db/schema/holds.schema';
import { LedgerService } from '../ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { CreateHoldDto, HoldActionDto } from './dto/hold.dto';
import { HoldsRepository } from './repository/holds.repository';

export interface HoldResult {
  hold: Hold;
  account: Account;
  availableBalance: string;
  journalEntry: unknown;
  postings: unknown;
}

export interface CreateHoldResult extends HoldResult {
  holdId: string;
}

@Injectable()
export class HoldsService {
  constructor(
    private readonly holdsRepository: HoldsRepository,
    private readonly accountsRepository: AccountsRepository,
    private readonly ledgerService: LedgerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly outbox: OutboxService,
  ) {}

  create(
    accountId: string,
    actorId: string,
    key: string,
    dto: CreateHoldDto,
  ): Promise<IdempotentResult<CreateHoldResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'holds:create',
        key,
        payload: { accountId, ...dto },
      },
      async (tx) => {
        const delta = this.positiveAmount(dto.amount);
        const snapshot = await this.accountsRepository.findById(accountId, tx);
        const account = this.requireActiveUserAccount(snapshot, accountId);
        const escrow = await this.ensureInternalAccount(
          'ESCROW',
          account.currency,
          tx,
        );
        // Lock order: idempotency → (no reserve) → (hold not yet created) →
        // accounts by ascending UUID.
        const locked = await this.lockAccounts([account.id, escrow.id], tx);
        const lockedAccount = this.requireLocked(locked, account.id);
        const lockedEscrow = this.requireLocked(locked, escrow.id);

        const balance = parseDecimalToScaledBigInt(lockedAccount.balance);
        const lockedBalance = parseDecimalToScaledBigInt(
          lockedAccount.lockedBalance,
        );
        if (balance - lockedBalance < delta) {
          throw new BadRequestException(
            'Saldo disponível insuficiente para bloqueio',
          );
        }

        const amount = formatScaledBigIntToDecimal(delta);
        const hold = await this.holdsRepository.create(
          {
            accountId: lockedAccount.id,
            amount,
            reference: dto.reference ?? null,
            description: dto.description,
            createdBy: actorId,
          },
          tx,
        );

        const updatedAccount = await this.accountsRepository.updateBalances(
          lockedAccount.id,
          {
            balance: lockedAccount.balance,
            lockedBalance: formatScaledBigIntToDecimal(lockedBalance + delta),
          },
          tx,
        );
        await this.accountsRepository.updateBalances(
          lockedEscrow.id,
          {
            balance: formatScaledBigIntToDecimal(
              parseDecimalToScaledBigInt(lockedEscrow.balance) + delta,
            ),
            lockedBalance: lockedEscrow.lockedBalance,
          },
          tx,
        );

        const { entry, postings } = await this.ledgerService.recordEntry(
          {
            description: dto.description,
            createdBy: actorId,
            type: 'hold',
            holdId: hold.id,
            idempotencyKey: key,
            reference: dto.reference ?? null,
            legs: [
              {
                accountId: lockedAccount.id,
                amount,
                type: 'debit',
              },
              {
                accountId: lockedEscrow.id,
                amount,
                type: 'credit',
              },
            ],
          },
          tx,
        );

        await this.outbox.record(
          {
            eventType: 'hold.created',
            aggregateType: 'hold',
            aggregateId: hold.id,
            dedupeKey: entry.id,
            payload: {
              holdId: hold.id,
              journalEntryId: entry.id,
              accountId: account.id,
              userId: account.userId,
              currency: account.currency,
              amount,
            },
          },
          tx,
        );

        return {
          status: 200,
          body: {
            holdId: hold.id,
            hold,
            account: updatedAccount!,
            availableBalance: formatScaledBigIntToDecimal(
              balance - (lockedBalance + delta),
            ),
            journalEntry: entry,
            postings,
          },
        };
      },
    );
  }

  release(
    holdId: string,
    actorId: string,
    key: string,
    dto: HoldActionDto,
  ): Promise<IdempotentResult<HoldResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'holds:release',
        key,
        payload: { holdId, ...dto },
      },
      (tx) => this.settle(holdId, actorId, key, dto, 'release', tx),
    );
  }

  capture(
    holdId: string,
    actorId: string,
    key: string,
    dto: HoldActionDto,
  ): Promise<IdempotentResult<HoldResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'holds:capture',
        key,
        payload: { holdId, ...dto },
      },
      (tx) => this.settle(holdId, actorId, key, dto, 'capture', tx),
    );
  }

  async findById(holdId: string): Promise<Hold> {
    const hold = await this.holdsRepository.findById(holdId);
    if (!hold) {
      throw new NotFoundException(`Hold ${holdId} não encontrado`);
    }
    return hold;
  }

  async findByAccountId(accountId: string): Promise<Hold[]> {
    const account = await this.accountsRepository.findById(accountId);
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    return this.holdsRepository.findByAccountId(accountId);
  }

  private async settle(
    holdId: string,
    actorId: string,
    key: string,
    dto: HoldActionDto,
    type: 'release' | 'capture',
    tx: DbExecutor,
  ): Promise<{ status: number; body: HoldResult }> {
    // Lock order: idempotency → reserves (not needed) → hold → accounts.
    const hold = await this.holdsRepository.findByIdForUpdate(holdId, tx);
    if (!hold) {
      throw new NotFoundException(`Hold ${holdId} não encontrado`);
    }
    if (hold.status !== ACTIVE_HOLD_STATUS) {
      throw new BadRequestException(`Hold ${holdId} já está encerrado`);
    }

    const amount = parseDecimalToScaledBigInt(hold.amount);
    const released = parseDecimalToScaledBigInt(hold.releasedAmount);
    const captured = parseDecimalToScaledBigInt(hold.capturedAmount);
    const remaining = amount - released - captured;

    const delta = dto.amount ? this.positiveAmount(dto.amount) : remaining;

    if (delta <= 0n) {
      throw new BadRequestException(
        'O hold não possui valor restante para movimentar',
      );
    }
    if (delta > remaining) {
      throw new BadRequestException(
        `Valor excede o restante do hold (${formatScaledBigIntToDecimal(remaining)})`,
      );
    }

    const accountSnapshot = await this.accountsRepository.findById(
      hold.accountId,
      tx,
    );
    const account = this.requireUserAccount(accountSnapshot, hold.accountId);

    const escrow = await this.ensureInternalAccount(
      'ESCROW',
      account.currency,
      tx,
    );
    const internalIds = [account.id, escrow.id];
    let systemId: string | null = null;
    if (type === 'capture') {
      const system = await this.ensureInternalAccount(
        'SYSTEM',
        account.currency,
        tx,
      );
      systemId = system.id;
      internalIds.push(system.id);
    }

    const locked = await this.lockAccounts(internalIds, tx);
    const lockedAccount = this.requireLocked(locked, account.id);
    const lockedEscrow = this.requireLocked(locked, escrow.id);

    const balance = parseDecimalToScaledBigInt(lockedAccount.balance);
    const lockedBalance = parseDecimalToScaledBigInt(
      lockedAccount.lockedBalance,
    );
    if (lockedBalance < delta) {
      throw new BadRequestException(
        'Saldo bloqueado insuficiente para a operação do hold',
      );
    }
    if (type === 'capture' && balance < delta) {
      throw new BadRequestException('Saldo insuficiente para captura do hold');
    }

    const formatted = formatScaledBigIntToDecimal(delta);
    const nextReleased = type === 'release' ? released + delta : released;
    const nextCaptured = type === 'capture' ? captured + delta : captured;
    const closed = nextReleased + nextCaptured === amount;

    const updatedHold = await this.holdsRepository.update(
      hold.id,
      {
        releasedAmount: formatScaledBigIntToDecimal(nextReleased),
        capturedAmount: formatScaledBigIntToDecimal(nextCaptured),
        status: closed ? 'CLOSED' : 'ACTIVE',
      },
      tx,
    );

    const nextBalance = type === 'capture' ? balance - delta : balance;
    const nextLockedBalance = lockedBalance - delta;

    const updatedAccount = await this.accountsRepository.updateBalances(
      lockedAccount.id,
      {
        balance: formatScaledBigIntToDecimal(nextBalance),
        lockedBalance: formatScaledBigIntToDecimal(nextLockedBalance),
      },
      tx,
    );

    await this.accountsRepository.updateBalances(
      lockedEscrow.id,
      {
        balance: formatScaledBigIntToDecimal(
          parseDecimalToScaledBigInt(lockedEscrow.balance) - delta,
        ),
        lockedBalance: lockedEscrow.lockedBalance,
      },
      tx,
    );

    let legs: { accountId: string; amount: string; type: 'debit' | 'credit' }[];
    if (type === 'release') {
      legs = [
        {
          accountId: lockedEscrow.id,
          amount: formatted,
          type: 'debit',
        },
        {
          accountId: lockedAccount.id,
          amount: formatted,
          type: 'credit',
        },
      ];
    } else {
      const system = this.requireLocked(locked, systemId!);
      await this.accountsRepository.updateBalances(
        system.id,
        {
          balance: formatScaledBigIntToDecimal(
            parseDecimalToScaledBigInt(system.balance) + delta,
          ),
          lockedBalance: system.lockedBalance,
        },
        tx,
      );
      legs = [
        {
          accountId: lockedEscrow.id,
          amount: formatted,
          type: 'debit',
        },
        {
          accountId: system.id,
          amount: formatted,
          type: 'credit',
        },
      ];
    }

    const { entry, postings } = await this.ledgerService.recordEntry(
      {
        description:
          dto.description ??
          `${type === 'release' ? 'Liberação' : 'Captura'} do hold ${hold.id}`,
        createdBy: actorId,
        type,
        holdId: hold.id,
        idempotencyKey: key,
        legs,
      },
      tx,
    );

    await this.outbox.record(
      {
        eventType: type === 'release' ? 'hold.released' : 'hold.captured',
        aggregateType: 'hold',
        aggregateId: hold.id,
        dedupeKey: entry.id,
        payload: {
          holdId: hold.id,
          journalEntryId: entry.id,
          accountId: account.id,
          userId: account.userId,
          currency: account.currency,
          amount: formatted,
        },
      },
      tx,
    );

    return {
      status: 200,
      body: {
        hold: updatedHold,
        account: updatedAccount!,
        availableBalance: formatScaledBigIntToDecimal(
          nextBalance - nextLockedBalance,
        ),
        journalEntry: entry,
        postings,
      },
    };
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

  private positiveAmount(value: string): bigint {
    const parsed = parseDecimalToScaledBigInt(value);
    if (parsed <= 0n) {
      throw new BadRequestException('Valor deve ser maior que zero');
    }
    return parsed;
  }

  private requireActiveUserAccount(
    account: Account | null,
    accountId: string,
  ): Account {
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.type !== 'USER' || !account.userId) {
      throw new BadRequestException(
        `Conta ${accountId} não é uma conta de usuário`,
      );
    }
    if (account.status !== 'ACTIVE') {
      throw new BadRequestException(`Conta ${accountId} não está ativa`);
    }
    return account;
  }

  /**
   * Release/capture must be able to settle holds on accounts that were
   * deactivated after the hold was created; otherwise locked funds would stay
   * stuck forever. Only the account type/ownership is checked here.
   */
  private requireUserAccount(
    account: Account | null,
    accountId: string,
  ): Account {
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.type !== 'USER' || !account.userId) {
      throw new BadRequestException(
        `Conta ${accountId} não é uma conta de usuário`,
      );
    }
    return account;
  }

  private requireLocked(locked: Account[], id: string): Account {
    const account = locked.find((candidate) => candidate.id === id);
    if (!account) {
      throw new NotFoundException(`Conta ${id} não encontrada`);
    }
    return account;
  }

  private async lockAccounts(
    ids: string[],
    tx: DbExecutor,
  ): Promise<Account[]> {
    const unique = [...new Set(ids)];
    const locked = await this.accountsRepository.lockAccounts(unique, tx);
    if (locked.length !== unique.length) {
      const found = new Set(locked.map((account) => account.id));
      const missing = unique.find((id) => !found.has(id));
      throw new NotFoundException(`Conta ${missing} não encontrada`);
    }
    return locked;
  }

  private async ensureInternalAccount(
    type: 'SYSTEM' | 'ESCROW',
    currency: string,
    tx: DbExecutor,
  ): Promise<Account> {
    const account = await this.accountsRepository.ensureInternalAccount(
      type,
      currency,
      tx,
    );
    if (!account) {
      throw new InternalServerErrorException(
        `Não foi possível garantir a conta interna ${type} para ${currency}`,
      );
    }
    return account;
  }
}
