import { createHmac } from 'node:crypto';
import { WebhookDeliveryHandler } from './webhook-delivery.handler';
import { WebhookUrlValidator } from '../ssrf/webhook-url.validator';
import type { WebhookDelivery } from '../../db/schema/webhook-deliveries.schema';
import type { WebhookEndpoint } from '../../db/schema/webhook-endpoints.schema';
import type { OutboxEvent } from '../../db/schema/outbox-events.schema';

function makeDelivery(
  overrides: Partial<WebhookDelivery> = {},
): WebhookDelivery {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    endpointId: '22222222-2222-2222-2222-222222222222',
    eventId: '33333333-3333-3333-3333-333333333333',
    status: 'PENDING',
    attempts: 0,
    lastStatusCode: null,
    lastError: null,
    deliveredAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

const endpoint: WebhookEndpoint = {
  id: '22222222-2222-2222-2222-222222222222',
  url: 'https://example.com/hook',
  secret: 'segredo-de-teste',
  eventTypes: ['mint.completed'],
  active: true,
  createdBy: '44444444-4444-4444-4444-444444444444',
  createdAt: new Date(),
  updatedAt: new Date(),
};

const event: OutboxEvent = {
  id: '33333333-3333-3333-3333-333333333333',
  eventType: 'mint.completed',
  aggregateType: 'journal_entry',
  aggregateId: '55555555-5555-5555-5555-555555555555',
  payload: { amount: '0.00000001', currency: 'STBC' },
  dedupeKey: 'd1',
  status: 'PUBLISHED',
  attempts: 0,
  availableAt: new Date(),
  publishedAt: new Date(),
  lastError: null,
  createdAt: new Date(),
};

function setup(delivery: WebhookDelivery = makeDelivery()) {
  const repository = {
    findDeliveryById: jest.fn().mockResolvedValue(delivery),
    findEndpointById: jest.fn().mockResolvedValue({ ...endpoint }),
    findEventById: jest.fn().mockResolvedValue({ ...event }),
    updateDelivery: jest.fn().mockResolvedValue(delivery),
  };
  const validator = new WebhookUrlValidator(async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  const transport = { send: jest.fn() };
  const handler = new WebhookDeliveryHandler(
    repository as never,
    validator,
    transport as never,
  );
  return { repository, validator, transport, handler };
}

const context = (attemptsMade = 0, attempts = 10) => ({
  attemptsMade,
  attempts,
});

describe('WebhookDeliveryHandler', () => {
  it('2xx entrega e a assinatura é recalculável', async () => {
    const { repository, transport, handler } = setup();
    transport.send.mockResolvedValue({ statusCode: 200 });

    await handler.handle({ deliveryId: 'd1' }, context());

    expect(repository.updateDelivery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'DELIVERED', lastStatusCode: 200 }),
    );
    const [, body, headers] = transport.send.mock.calls[0] as [
      string,
      string,
      Record<string, string>,
    ];
    const expected = createHmac('sha256', endpoint.secret)
      .update(`${headers['x-moeda-timestamp']}.${body}`)
      .digest('hex');
    expect(headers['x-moeda-signature']).toBe(
      `t=${headers['x-moeda-timestamp']},v1=${expected}`,
    );
    expect(headers['x-moeda-event-type']).toBe('mint.completed');
    expect(headers['x-moeda-event-id']).toBe(event.id);
  });

  it('4xx (exceto 408/429) é falha permanente sem retry', async () => {
    const { repository, transport, handler } = setup();
    transport.send.mockResolvedValue({ statusCode: 400 });

    await expect(
      handler.handle({ deliveryId: 'd1' }, context()),
    ).resolves.toBeUndefined();
    expect(repository.updateDelivery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'FAILED', lastStatusCode: 400 }),
    );
  });

  it('408 e 429 são transitórios e repetem', async () => {
    const { transport, handler } = setup();
    transport.send.mockResolvedValue({ statusCode: 429 });

    await expect(
      handler.handle({ deliveryId: 'd1' }, context(0, 10)),
    ).rejects.toThrow(/429/);
  });

  it('3xx é falha permanente com last_error de redirecionamento', async () => {
    const { repository, transport, handler } = setup();
    transport.send.mockResolvedValue({ statusCode: 302 });

    await expect(
      handler.handle({ deliveryId: 'd1' }, context()),
    ).resolves.toBeUndefined();
    expect(repository.updateDelivery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'FAILED',
        lastStatusCode: 302,
        lastError: 'Redirecionamento não permitido',
      }),
    );
  });

  it('5xx repete e na última tentativa vira FAILED', async () => {
    const { repository, transport, handler } = setup();
    transport.send.mockResolvedValue({ statusCode: 500 });

    await expect(
      handler.handle({ deliveryId: 'd1' }, context(0, 2)),
    ).rejects.toThrow(/500/);

    await expect(
      handler.handle({ deliveryId: 'd1' }, context(1, 2)),
    ).resolves.toBeUndefined();
    expect(repository.updateDelivery).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('endpoint inativo vira FAILED sem enviar', async () => {
    const { repository, transport, handler } = setup();
    repository.findEndpointById.mockResolvedValue({
      ...endpoint,
      active: false,
    });

    await handler.handle({ deliveryId: 'd1' }, context());

    expect(transport.send).not.toHaveBeenCalled();
    expect(repository.updateDelivery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'FAILED' }),
    );
  });

  it('URL bloqueada por SSRF vira FAILED sem enviar', async () => {
    const { repository, transport, handler } = setup();
    repository.findEndpointById.mockResolvedValue({
      ...endpoint,
      url: 'https://127.0.0.1/hook',
    });

    await handler.handle({ deliveryId: 'd1' }, context());

    expect(transport.send).not.toHaveBeenCalled();
    expect(repository.updateDelivery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'FAILED',
        lastError: expect.any(String),
      }),
    );
  });

  it('entrega já DELIVERED é no-op', async () => {
    const { transport, handler } = setup(makeDelivery({ status: 'DELIVERED' }));

    await handler.handle({ deliveryId: 'd1' }, context());

    expect(transport.send).not.toHaveBeenCalled();
  });
});
