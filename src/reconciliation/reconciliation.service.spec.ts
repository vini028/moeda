import { NotFoundException } from '@nestjs/common';
import { ReconciliationService } from './reconciliation.service';
import type { ReconciliationRun } from '../db/schema/reconciliation-runs.schema';

function makeRun(
  overrides: Partial<ReconciliationRun> = {},
): ReconciliationRun {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    currency: 'STBC',
    trigger: 'SCHEDULE',
    ok: false,
    violations: [],
    startedAt: new Date('2026-01-01T04:00:00.000Z'),
    finishedAt: null,
    triggeredBy: null,
    ...overrides,
  };
}

function setup() {
  const repository = {
    hasRunForDay: jest.fn().mockResolvedValue(false),
    transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb({})),
    insert: jest.fn().mockResolvedValue(makeRun()),
    finish: jest.fn(async (id: string, input: unknown) => ({
      ...makeRun({ id }),
      ...(input as object),
      finishedAt: new Date(),
    })),
    findById: jest.fn(),
    list: jest.fn(),
    distinctCurrencies: jest.fn().mockResolvedValue(['STBC', 'USDC']),
  };
  const auditService = {
    verifyInvariants: jest.fn().mockResolvedValue({ ok: true, violations: [] }),
  };
  const outbox = { record: jest.fn().mockResolvedValue(null) };
  const service = new ReconciliationService(
    repository as never,
    auditService as never,
    outbox as never,
  );
  return { repository, auditService, outbox, service };
}

describe('ReconciliationService', () => {
  it('estado consistente grava ok: true sem evento', async () => {
    const { repository, outbox, service } = setup();

    const outcome = await service.run({
      currency: 'STBC',
      trigger: 'SCHEDULE',
    });

    expect(outcome?.result.ok).toBe(true);
    expect(repository.finish).toHaveBeenCalledWith(
      expect.any(String),
      { ok: true, violations: [] },
      expect.anything(),
    );
    expect(outbox.record).not.toHaveBeenCalled();
  });

  it('estado inconsistente salva violações e registra reconciliation.failed', async () => {
    const { auditService, outbox, service } = setup();
    const violations = [{ type: 'global_balance' }];
    auditService.verifyInvariants.mockResolvedValue({
      ok: false,
      violations,
    });

    const outcome = await service.run({
      currency: 'STBC',
      trigger: 'SCHEDULE',
    });

    expect(outcome?.result.ok).toBe(false);
    expect(outbox.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'reconciliation.failed',
        aggregateType: 'reconciliation_run',
        payload: expect.objectContaining({ violations }),
      }),
      expect.anything(),
    );
  });

  it('hasRunForDay evita segunda execução agendada no mesmo dia', async () => {
    const { repository, service } = setup();
    repository.hasRunForDay.mockResolvedValue(true);

    const outcome = await service.run({
      currency: 'STBC',
      trigger: 'SCHEDULE',
    });

    expect(outcome).toBeNull();
    expect(repository.transaction).not.toHaveBeenCalled();
  });

  it('execução manual não consulta hasRunForDay e guarda o autor', async () => {
    const { repository, service } = setup();

    await service.run({
      currency: 'STBC',
      trigger: 'MANUAL',
      triggeredBy: 'admin-1',
    });

    expect(repository.hasRunForDay).not.toHaveBeenCalled();
    expect(repository.insert).toHaveBeenCalledWith(
      { currency: 'STBC', trigger: 'MANUAL', triggeredBy: 'admin-1' },
      expect.anything(),
    );
  });

  it('moedas distintas são enumeradas', async () => {
    const { service } = setup();
    await expect(service.distinctCurrencies()).resolves.toEqual([
      'STBC',
      'USDC',
    ]);
  });

  it('findById inexistente retorna 404', async () => {
    const { repository, service } = setup();
    repository.findById.mockResolvedValue(null);
    await expect(service.findById('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
