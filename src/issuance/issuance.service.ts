import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  BadRequestException,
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
import {
  BURN_PAYOUT_SETTLEMENT_KIND,
  MINT_SETTLEMENT_KIND,
} from '../db/schema/settlements.schema';
import { LedgerService } from '../ledger/ledger.service';
import { OutboxService } from '../outbox/outbox.service';
import { ReservesRepository } from '../reserves/repository/reserves.repository';
import { SettlementsService } from '../settlements/settlements.service';
import { IssuanceDto } from './dto/issuance.dto';

export interface IssuanceResult {
  account: Account;
  journalEntry: unknown;
  postings: unknown;
  availableBacking: string;
}

@Injectable()
export class IssuanceService {
  constructor(
    private readonly accountsRepository: AccountsRepository,
    private readonly reservesRepository: ReservesRepository,
    private readonly ledgerService: LedgerService,
    private readonly idempotencyService: IdempotencyService,
    private readonly settlementsService: SettlementsService,
    private readonly outbox: OutboxService,
  ) {}

  mint(
    actorId: string,
    key: string,
    dto: IssuanceDto,
  ): Promise<IdempotentResult<IssuanceResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'issuance:mint',
        key,
        payload: dto,
      },
      async (tx) => {
        const delta = this.positiveAmount(dto.amount);
        const snapshot = await this.accountsRepository.findById(
          dto.accountId,
          tx,
        );
        const currency = this.requireUserAccount(
          snapshot,
          dto.accountId,
        ).currency;

        // Lock order: idempotency (outer) → reserves → accounts (UUID asc).
        const reserve = await this.reservesRepository.lockReserve(currency, tx);
        const system = await this.ensureInternalAccount('SYSTEM', currency, tx);
        const locked = await this.lockAccounts([dto.accountId, system.id], tx);
        const account = this.requireUserAccount(
          this.requireLocked(locked, dto.accountId),
          dto.accountId,
        );
        const lockedSystem = this.requireLocked(locked, system.id);

        const systemBalance = parseDecimalToScaledBigInt(lockedSystem.balance);
        const netIssuance = -systemBalance;
        const reserveBalance = parseDecimalToScaledBigInt(reserve.balance);
        const availableBacking = reserveBalance - netIssuance;

        if (delta > availableBacking) {
          throw new ConflictException('Lastro insuficiente para a emissão');
        }

        const amount = formatScaledBigIntToDecimal(delta);
        const updatedAccount = await this.accountsRepository.updateBalances(
          account.id,
          {
            balance: formatScaledBigIntToDecimal(
              parseDecimalToScaledBigInt(account.balance) + delta,
            ),
            lockedBalance: account.lockedBalance,
          },
          tx,
        );
        await this.accountsRepository.updateBalances(
          lockedSystem.id,
          {
            balance: formatScaledBigIntToDecimal(systemBalance - delta),
            lockedBalance: lockedSystem.lockedBalance,
          },
          tx,
        );

        const { entry, postings } = await this.ledgerService.recordEntry(
          {
            description: dto.description,
            createdBy: actorId,
            type: 'mint',
            reference: dto.reference ?? null,
            idempotencyKey: key,
            legs: [
              {
                accountId: lockedSystem.id,
                amount,
                type: 'debit',
              },
              {
                accountId: account.id,
                amount,
                type: 'credit',
              },
            ],
          },
          tx,
        );

        // The external leg and the domain event are written in the SAME
        // transaction as the ledger entry. The relay publishes them later.
        const settlement = await this.settlementsService.createForJournalEntry(
          {
            kind: MINT_SETTLEMENT_KIND,
            journalEntryId: entry.id,
            accountId: account.id,
            currency,
            amount,
          },
          tx,
        );
        await this.outbox.record(
          {
            eventType: 'mint.completed',
            aggregateType: 'journal_entry',
            aggregateId: entry.id,
            dedupeKey: entry.id,
            payload: {
              settlementId: settlement.id,
              journalEntryId: entry.id,
              accountId: account.id,
              userId: account.userId,
              currency,
              amount,
            },
          },
          tx,
        );

        return {
          status: 200,
          body: {
            account: updatedAccount!,
            journalEntry: entry,
            postings,
            availableBacking: formatScaledBigIntToDecimal(
              availableBacking - delta,
            ),
          },
        };
      },
    );
  }

  burn(
    actorId: string,
    key: string,
    dto: IssuanceDto,
  ): Promise<IdempotentResult<IssuanceResult>> {
    return this.runIdempotent(
      {
        actorId,
        operation: 'issuance:burn',
        key,
        payload: dto,
      },
      async (tx) => {
        const delta = this.positiveAmount(dto.amount);
        const snapshot = await this.accountsRepository.findById(
          dto.accountId,
          tx,
        );
        const currency = this.requireUserAccount(
          snapshot,
          dto.accountId,
        ).currency;

        // Burn also locks the reserve row so available backing is reported
        // from a consistent snapshot of reserves + net issuance.
        const reserve = await this.reservesRepository.lockReserve(currency, tx);
        const system = await this.ensureInternalAccount('SYSTEM', currency, tx);
        const locked = await this.lockAccounts([dto.accountId, system.id], tx);
        const account = this.requireUserAccount(
          this.requireLocked(locked, dto.accountId),
          dto.accountId,
        );
        const lockedSystem = this.requireLocked(locked, system.id);

        const balance = parseDecimalToScaledBigInt(account.balance);
        const lockedBalance = parseDecimalToScaledBigInt(account.lockedBalance);
        if (balance - lockedBalance < delta) {
          throw new BadRequestException(
            'Saldo disponível insuficiente para a queima',
          );
        }

        const systemBalance = parseDecimalToScaledBigInt(lockedSystem.balance);
        const amount = formatScaledBigIntToDecimal(delta);

        const updatedAccount = await this.accountsRepository.updateBalances(
          account.id,
          {
            balance: formatScaledBigIntToDecimal(balance - delta),
            lockedBalance: account.lockedBalance,
          },
          tx,
        );
        await this.accountsRepository.updateBalances(
          lockedSystem.id,
          {
            balance: formatScaledBigIntToDecimal(systemBalance + delta),
            lockedBalance: lockedSystem.lockedBalance,
          },
          tx,
        );

        const { entry, postings } = await this.ledgerService.recordEntry(
          {
            description: dto.description,
            createdBy: actorId,
            type: 'burn',
            reference: dto.reference ?? null,
            idempotencyKey: key,
            legs: [
              {
                accountId: account.id,
                amount,
                type: 'debit',
              },
              {
                accountId: lockedSystem.id,
                amount,
                type: 'credit',
              },
            ],
          },
          tx,
        );

        const newNetIssuance = -(systemBalance + delta);
        const availableBacking =
          parseDecimalToScaledBigInt(reserve.balance) - newNetIssuance;

        // Burn only moves user/SYSTEM balances here. Backing is withdrawn by
        // the payout handler AFTER the external payout is confirmed, in its own
        // idempotent transaction.
        const settlement = await this.settlementsService.createForJournalEntry(
          {
            kind: BURN_PAYOUT_SETTLEMENT_KIND,
            journalEntryId: entry.id,
            accountId: account.id,
            currency,
            amount,
          },
          tx,
        );
        await this.outbox.record(
          {
            eventType: 'burn.completed',
            aggregateType: 'journal_entry',
            aggregateId: entry.id,
            dedupeKey: entry.id,
            payload: {
              settlementId: settlement.id,
              journalEntryId: entry.id,
              accountId: account.id,
              userId: account.userId,
              currency,
              amount,
            },
          },
          tx,
        );

        return {
          status: 200,
          body: {
            account: updatedAccount!,
            journalEntry: entry,
            postings,
            availableBacking: formatScaledBigIntToDecimal(availableBacking),
          },
        };
      },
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

  private positiveAmount(value: string): bigint {
    const parsed = parseDecimalToScaledBigInt(value);
    if (parsed <= 0n) {
      throw new BadRequestException('Valor deve ser maior que zero');
    }
    return parsed;
  }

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
    if (account.status !== 'ACTIVE') {
      throw new BadRequestException(`Conta ${accountId} não está ativa`);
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
