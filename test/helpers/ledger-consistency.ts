import { INestApplication } from '@nestjs/common';
import { LedgerAuditService } from '../../src/ledger/ledger-audit.service';

export async function expectLedgerConsistent(
  app: INestApplication,
  currency = 'STBC',
): Promise<void> {
  const auditService = app.get(LedgerAuditService);
  const result = await auditService.verifyInvariants(currency);

  if (!result.ok || result.violations.length > 0) {
    throw new Error(
      `Ledger inconsistente para ${currency}: ${JSON.stringify(result.violations, null, 2)}`,
    );
  }

  expect(result).toEqual({ ok: true, violations: [] });
}
