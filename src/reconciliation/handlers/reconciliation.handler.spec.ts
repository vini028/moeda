import { ReconciliationHandler } from './reconciliation.handler';

function setup() {
  const service = { run: jest.fn() };
  const handler = new ReconciliationHandler(service as never);
  return { service, handler };
}

const context = { attemptsMade: 0, attempts: 3 };

describe('ReconciliationHandler', () => {
  it('executa a conciliação da moeda com trigger padrão SCHEDULE', async () => {
    const { service, handler } = setup();
    service.run.mockResolvedValue({
      result: { ok: true, violations: [] },
      skipped: false,
    });

    await handler.handle({ currency: 'STBC' }, context);

    expect(service.run).toHaveBeenCalledWith({
      currency: 'STBC',
      trigger: 'SCHEDULE',
      triggeredBy: null,
    });
  });

  it('quando já executou hoje (null) não falha', async () => {
    const { service, handler } = setup();
    service.run.mockResolvedValue(null);

    await expect(
      handler.handle({ currency: 'STBC' }, context),
    ).resolves.toBeUndefined();
  });

  it('execução manual propaga o trigger e o autor', async () => {
    const { service, handler } = setup();
    service.run.mockResolvedValue({
      result: { ok: true, violations: [] },
      skipped: false,
    });

    await handler.handle(
      { currency: 'USDC', trigger: 'MANUAL', triggeredBy: 'admin-1' },
      context,
    );

    expect(service.run).toHaveBeenCalledWith({
      currency: 'USDC',
      trigger: 'MANUAL',
      triggeredBy: 'admin-1',
    });
  });

  it('conciliação com violações não lança (resultado já persistido)', async () => {
    const { service, handler } = setup();
    service.run.mockResolvedValue({
      result: { ok: false, violations: [{ type: 'x' }] },
      skipped: false,
    });

    await expect(
      handler.handle({ currency: 'STBC' }, context),
    ).resolves.toBeUndefined();
  });
});
