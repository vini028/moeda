import { ConflictException, Injectable } from '@nestjs/common';
import { AccountsRepository } from '../accounts/repository/accounts.repository';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from '../accounts/utils/decimal-amount.util';
import { DbExecutor } from '../db/db-executor';
import {
  IdempotencyService,
  IdempotentResult,
} from '../common/idempotency/idempotency.service';
import { ReserveOperationDto } from './dto/reserve-operation.dto';
import { ReservesRepository } from './repository/reserves.repository';

export interface ReserveSummary {
  currency: string;
  reserveBalance: string;
  netIssuance: string;
  availableBacking: string;
}

export interface ReserveMovementResult {
  currency: string;
  reserveBalance: string;
  entry: {
    id: string;
    type: string;
    amount: string;
    reference: string | null;
    description: string;
    createdBy: string;
    createdAt: Date;
  };
}

@Injectable()
export class ReservesService {
  constructor(
    private readonly reservesRepository: ReservesRepository,
    private readonly accountsRepository: AccountsRepository,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  async deposit(
    currency: string,
    actorId: string,
    key: string,
    dto: ReserveOperationDto,
  ): Promise<IdempotentResult<ReserveMovementResult>> {
    return this.idempotencyService.run(
      {
        actorId,
        operation: `reserves:deposit:${currency}`,
        key,
        payload: dto,
      },
      (tx) => this.move(currency, actorId, key, 'deposit', dto, tx),
    );
  }

  async withdraw(
    currency: string,
    actorId: string,
    key: string,
    dto: ReserveOperationDto,
  ): Promise<IdempotentResult<ReserveMovementResult>> {
    return this.idempotencyService.run(
      {
        actorId,
        operation: `reserves:withdrawal:${currency}`,
        key,
        payload: dto,
      },
      (tx) => this.move(currency, actorId, key, 'withdrawal', dto, tx),
    );
  }

  async getSummary(
    currency: string,
    executor?: DbExecutor,
  ): Promise<ReserveSummary> {
    const reserve = await this.reservesRepository.findReserve(
      currency,
      executor,
    );
    const netIssuance = await this.netIssuance(currency, executor);
    const reserveBalance = parseDecimalToScaledBigInt(
      reserve?.balance ?? '0',
    );

    return {
      currency,
      reserveBalance: formatScaledBigIntToDecimal(reserveBalance),
      netIssuance: formatScaledBigIntToDecimal(netIssuance),
      availableBacking: formatScaledBigIntToDecimal(
        reserveBalance - netIssuance,
      ),
    };
  }

  /** Net issuance is the mirror of the SYSTEM liability balance. */
  async netIssuance(
    currency: string,
    executor?: DbExecutor,
  ): Promise<bigint> {
    const system = await this.accountsRepository.findInternalAccount(
      'SYSTEM',
      currency,
      executor,
    );
    return -parseDecimalToScaledBigInt(system?.balance ?? '0');
  }

  private async move(
    currency: string,
    actorId: string,
    key: string,
    type: 'deposit' | 'withdrawal',
    dto: ReserveOperationDto,
    tx: DbExecutor,
  ): Promise<{ status: number; body: ReserveMovementResult }> {
    const delta = parseDecimalToScaledBigInt(dto.amount);
    if (delta <= 0n) {
      throw new ConflictException('Valor da movimentação deve ser maior que zero');
    }

    // Lock order: idempotency (outer transaction) → reserves → accounts.
    const reserve = await this.reservesRepository.lockReserve(currency, tx);
    const current = parseDecimalToScaledBigInt(reserve.balance);

    if (type === 'withdrawal') {
      const netIssuance = await this.netIssuance(currency, tx);
      const available = current - netIssuance;
      if (delta > available) {
        throw new ConflictException(
          'Lastro disponível insuficiente para a retirada',
        );
      }
    }

    const next = type === 'deposit' ? current + delta : current - delta;
    const updated = await this.reservesRepository.updateBalance(
      currency,
      formatScaledBigIntToDecimal(next),
      tx,
    );
    const entry = await this.reservesRepository.insertEntry(
      {
        currency,
        type,
        amount: formatScaledBigIntToDecimal(delta),
        reference: dto.reference ?? null,
        description: dto.description,
        createdBy: actorId,
        idempotencyKey: key,
      },
      tx,
    );

    return {
      status: 200,
      body: {
        currency,
        reserveBalance: updated.balance,
        entry: {
          id: entry.id,
          type: entry.type,
          amount: entry.amount,
          reference: entry.reference,
          description: entry.description,
          createdBy: entry.createdBy,
          createdAt: entry.createdAt,
        },
      },
    };
  }
}
