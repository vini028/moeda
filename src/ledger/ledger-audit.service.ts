import { Injectable } from '@nestjs/common';
import {
  formatScaledBigIntToDecimal,
  parseDecimalToScaledBigInt,
} from '../accounts/utils/decimal-amount.util';
import type { AccountType } from '../db/schema/accounts.schema';
import type { DbExecutor } from './repository/ledger.repository';
import { LedgerAuditRepository } from './repository/ledger-audit.repository';

export type LedgerAuditViolationType =
  | 'global_balance'
  | 'account_mismatch'
  | 'unbalanced_entry'
  | 'insufficient_legs'
  | 'mixed_currency'
  | 'reserve_mismatch'
  | 'reserve_shortfall'
  | 'locked_mismatch';

export interface LedgerAuditViolation {
  type: LedgerAuditViolationType;
  message: string;
  details: Record<string, string | number>;
}

export interface LedgerAuditResult {
  ok: boolean;
  violations: LedgerAuditViolation[];
}

@Injectable()
export class LedgerAuditService {
  constructor(private readonly auditRepository: LedgerAuditRepository) {}

  async verifyInvariants(
    currency: string,
    executor?: DbExecutor,
  ): Promise<LedgerAuditResult> {
    const rows = await this.auditRepository.getAccountAggregates(
      currency,
      executor,
    );
    const violations: LedgerAuditViolation[] = [];

    let globalNetBalance = 0n;
    let systemBalance = 0n;

    for (const row of rows) {
      const balance = parseDecimalToScaledBigInt(row.balance);
      const lockedBalance = parseDecimalToScaledBigInt(row.lockedBalance);
      const credits = parseDecimalToScaledBigInt(row.credits);
      const debits = parseDecimalToScaledBigInt(row.debits);
      const expectedNet = credits - debits;

      globalNetBalance += balance - lockedBalance;
      if (row.type === 'SYSTEM') {
        systemBalance = balance;
      }

      if (row.type === 'USER') {
        const availableBalance = balance - lockedBalance;
        if (availableBalance !== expectedNet) {
          violations.push(
            this.buildAccountMismatch(
              row.id,
              row.type,
              expectedNet,
              availableBalance,
              `Saldo disponível da conta ${row.id} diverge do ledger`,
            ),
          );
        }
      } else if (row.type === 'SYSTEM' || row.type === 'ESCROW') {
        if (balance !== expectedNet) {
          violations.push(
            this.buildAccountMismatch(
              row.id,
              row.type,
              expectedNet,
              balance,
              `Saldo da conta interna ${row.id} (${row.type}) diverge do ledger`,
            ),
          );
        }
        if (lockedBalance !== 0n) {
          violations.push({
            type: 'account_mismatch',
            message: `Conta interna ${row.id} (${row.type}) não pode possuir saldo bloqueado`,
            details: {
              accountId: row.id,
              accountType: row.type,
              field: 'lockedBalance',
              expected: formatScaledBigIntToDecimal(0n),
              actual: formatScaledBigIntToDecimal(lockedBalance),
            },
          });
        }
      }
    }

    if (globalNetBalance !== 0n) {
      violations.push({
        type: 'global_balance',
        message: `Saldo global da moeda ${currency} não soma zero`,
        details: {
          currency,
          netBalance: formatScaledBigIntToDecimal(globalNetBalance),
        },
      });
    }

    const invalidEntries =
      await this.auditRepository.findInvalidJournalEntries(currency, executor);

    for (const entry of invalidEntries) {
      const debits = parseDecimalToScaledBigInt(entry.debits);
      const credits = parseDecimalToScaledBigInt(entry.credits);

      if (debits !== credits) {
        violations.push({
          type: 'unbalanced_entry',
          message: `Lançamento ${entry.journalEntryId} possui débitos diferentes de créditos`,
          details: {
            journalEntryId: entry.journalEntryId,
            debits: formatScaledBigIntToDecimal(debits),
            credits: formatScaledBigIntToDecimal(credits),
          },
        });
      }

      if (entry.legs < 2) {
        violations.push({
          type: 'insufficient_legs',
          message: `Lançamento ${entry.journalEntryId} possui menos de 2 pernas`,
          details: {
            journalEntryId: entry.journalEntryId,
            legs: entry.legs,
          },
        });
      }

      if (entry.currencies > 1) {
        violations.push({
          type: 'mixed_currency',
          message: `Lançamento ${entry.journalEntryId} envolve múltiplas moedas`,
          details: {
            journalEntryId: entry.journalEntryId,
            currencies: entry.currencies,
          },
        });
      }
    }

    // Reserve projection: balance must equal deposits − withdrawals, and the
    // backing must never be below the outstanding net issuance.
    const reserve = await this.auditRepository.getReserveAggregate(
      currency,
      executor,
    );
    const reserveBalance = reserve
      ? parseDecimalToScaledBigInt(reserve.balance)
      : 0n;
    const netIssuance = -systemBalance;

    if (reserve) {
      const deposits = parseDecimalToScaledBigInt(reserve.deposits);
      const withdrawals = parseDecimalToScaledBigInt(reserve.withdrawals);
      const expectedReserve = deposits - withdrawals;

      if (reserveBalance !== expectedReserve) {
        violations.push({
          type: 'reserve_mismatch',
          message: `Reserva da moeda ${currency} diverge das suas movimentações`,
          details: {
            currency,
            expected: formatScaledBigIntToDecimal(expectedReserve),
            actual: formatScaledBigIntToDecimal(reserveBalance),
          },
        });
      }
    }

    if (reserveBalance < netIssuance) {
      violations.push({
        type: 'reserve_shortfall',
        message: `Lastro da moeda ${currency} é inferior à emissão líquida`,
        details: {
          currency,
          reserveBalance: formatScaledBigIntToDecimal(reserveBalance),
          netIssuance: formatScaledBigIntToDecimal(netIssuance),
        },
      });
    }

    // Hold projection: locked_balance must equal the remaining amount of every
    // ACTIVE hold of the account.
    const holdRows = await this.auditRepository.getHoldLockedAggregates(
      currency,
      executor,
    );

    for (const row of holdRows) {
      const lockedBalance = parseDecimalToScaledBigInt(row.lockedBalance);
      const activeHoldRemaining = parseDecimalToScaledBigInt(
        row.activeHoldRemaining,
      );

      if (lockedBalance !== activeHoldRemaining) {
        violations.push({
          type: 'locked_mismatch',
          message: `Saldo bloqueado da conta ${row.accountId} diverge dos holds ativos`,
          details: {
            accountId: row.accountId,
            expected: formatScaledBigIntToDecimal(activeHoldRemaining),
            actual: formatScaledBigIntToDecimal(lockedBalance),
          },
        });
      }
    }

    return {
      ok: violations.length === 0,
      violations,
    };
  }

  private buildAccountMismatch(
    accountId: string,
    accountType: AccountType,
    expected: bigint,
    actual: bigint,
    message: string,
  ): LedgerAuditViolation {
    return {
      type: 'account_mismatch',
      message,
      details: {
        accountId,
        accountType,
        expected: formatScaledBigIntToDecimal(expected),
        actual: formatScaledBigIntToDecimal(actual),
      },
    };
  }
}
