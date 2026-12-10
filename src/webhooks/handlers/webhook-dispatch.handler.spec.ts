import { WebhookDispatchHandler } from './webhook-dispatch.handler';
import { deterministicJobId } from '../../queues/job-id.util';
import { QUEUE_NAMES, WEBHOOK_DELIVER_JOB } from '../../queues/queue.constants';
import type { OutboxEvent } from '../../db/schema/outbox-events.schema';
import type { WebhookEndpoint } from '../../db/schema/webhook-endpoints.schema';
import type { WebhookDelivery } from '../../db/schema/webhook-deliveries.schema';

function makeEvent(overrides: Partial<OutboxEvent> = {}): OutboxEvent {
  return {
    id: '33333333-3333-3333-3333-333333333333',
    eventType: 'transfer.completed',
    aggregateType: 'journal_entry',
    aggregateId: '55555555-5555-5555-5555-555555555555',
    payload: {
      amount: '0.00000001',
      currency: 'STBC',
      sourceUserId: 'user-src',
      targetUserId: 'user-dst',
    },
    dedupeKey: 'd1',
    status: 'PUBLISHED',
    attempts: 0,
    availableAt: new Date(),
    publishedAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function endpoint(id: string): WebhookEndpoint {
  return {
    id,
    url: `https://example.com/${id}`,
    secret: 's',
    eventTypes: ['transfer.completed'],
    active: true,
    createdBy: 'admin',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function delivery(
  id: string,
  endpointId: string,
  eventId: string,
): WebhookDelivery {
  return {
    id,
    endpointId,
    eventId,
    status: 'PENDING',
    attempts: 0,
    lastStatusCode: null,
    lastError: null,
    deliveredAt: null,
    createdAt: new Date(),
  };
}

function setup(event: OutboxEvent = makeEvent()) {
  const repository = {
    findEventById: jest.fn().mockResolvedValue(event),
    findActiveEndpointsForEventType: jest.fn().mockResolvedValue([]),
    createDelivery: jest.fn(),
    findDeliveryByEndpointAndEvent: jest.fn(),
  };
  const notifications = { insert: jest.fn().mockResolvedValue(null) };
  const producer = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const handler = new WebhookDispatchHandler(
    repository as never,
    notifications as never,
    producer as never,
  );
  return { repository, notifications, producer, handler };
}

const context = { attemptsMade: 0, attempts: 10 };

describe('WebhookDispatchHandler', () => {
  it('cria uma entrega por endpoint inscrito e enfileira com jobId determinístico', async () => {
    const { repository, producer, handler } = setup();
    repository.findActiveEndpointsForEventType.mockResolvedValue([
      endpoint('ep-1'),
      endpoint('ep-2'),
    ]);
    repository.createDelivery
      .mockResolvedValueOnce(delivery('del-1', 'ep-1', 'evt'))
      .mockResolvedValueOnce(delivery('del-2', 'ep-2', 'evt'));

    await handler.handle({ eventId: 'evt' }, context);

    expect(producer.enqueue).toHaveBeenCalledTimes(2);
    expect(producer.enqueue).toHaveBeenNthCalledWith(
      1,
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DELIVER_JOB,
      { deliveryId: 'del-1' },
      {
        jobId: deterministicJobId(
          QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
          WEBHOOK_DELIVER_JOB,
          'del-1',
          'del-1',
        ),
      },
    );
  });

  it('UNIQUE(endpoint_id, event_id) impede duplicação: reaproveita a entrega existente', async () => {
    const { repository, producer, handler } = setup();
    repository.findActiveEndpointsForEventType.mockResolvedValue([
      endpoint('ep-1'),
    ]);
    repository.createDelivery.mockResolvedValue(null);
    repository.findDeliveryByEndpointAndEvent.mockResolvedValue(
      delivery('existing', 'ep-1', 'evt'),
    );

    await handler.handle({ eventId: 'evt' }, context);

    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    expect(producer.enqueue.mock.calls[0][2]).toEqual({
      deliveryId: 'existing',
    });
  });

  it('gera user_notifications para os usuários envolvidos (origem e destino)', async () => {
    const { notifications, handler } = setup();

    await handler.handle({ eventId: 'evt' }, context);

    expect(notifications.insert).toHaveBeenCalledTimes(2);
    expect(notifications.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-src',
        type: 'transfer.completed',
        payload: expect.objectContaining({
          eventId: '33333333-3333-3333-3333-333333333333',
        }),
      }),
    );
    expect(notifications.insert).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-dst' }),
    );
  });

  it('evento inexistente lança erro', async () => {
    const { repository, handler } = setup();
    repository.findEventById.mockResolvedValue(null);
    await expect(
      handler.handle({ eventId: 'missing' }, context),
    ).rejects.toThrow(/não encontrado/);
  });
});
