import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WebhooksService } from './webhooks.service';
import { WebhookUrlValidator } from './ssrf/webhook-url.validator';
import { deterministicJobId } from '../queues/job-id.util';
import { QUEUE_NAMES, WEBHOOK_DELIVER_JOB } from '../queues/queue.constants';
import type { WebhookDelivery } from '../db/schema/webhook-deliveries.schema';

const publicEndpoint = {
  id: '11111111-1111-1111-1111-111111111111',
  url: 'https://example.com/hook',
  eventTypes: ['mint.completed'],
  active: true,
  createdBy: 'admin',
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeDelivery(
  overrides: Partial<WebhookDelivery> = {},
): WebhookDelivery {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    endpointId: publicEndpoint.id,
    eventId: '33333333-3333-3333-3333-333333333333',
    status: 'FAILED',
    attempts: 3,
    lastStatusCode: 500,
    lastError: 'erro',
    deliveredAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function setup() {
  const repository = {
    createEndpoint: jest.fn(async (input: object) => ({
      ...publicEndpoint,
      ...input,
    })),
    listEndpoints: jest.fn().mockResolvedValue([publicEndpoint]),
    deactivateEndpoint: jest.fn().mockResolvedValue(publicEndpoint),
    updateEndpoint: jest.fn().mockResolvedValue(publicEndpoint),
    findDeliveryById: jest.fn(),
    updateDelivery: jest.fn(async (id: string, input: object) => ({
      ...makeDelivery(),
      ...input,
    })),
    listDeliveries: jest.fn().mockResolvedValue([]),
  };
  const validator = new WebhookUrlValidator(async () => [
    { address: '93.184.216.34', family: 4 },
  ]);
  const producer = { enqueue: jest.fn().mockResolvedValue(undefined) };
  const service = new WebhooksService(
    repository as never,
    validator,
    producer as never,
  );
  return { repository, producer, service };
}

describe('WebhooksService', () => {
  it('cadastro devolve o segredo; a listagem não o expõe', async () => {
    const { service } = setup();

    const created = await service.createEndpoint('admin-1', {
      url: 'https://example.com/hook',
      eventTypes: ['mint.completed', 'mint.completed'],
    });
    expect(created.secret).toBeTruthy();
    expect(created.eventTypes).toEqual(['mint.completed']);

    const listed = await service.listEndpoints(10, 0);
    expect(JSON.stringify(listed)).not.toContain('secret');
    expect(JSON.stringify(listed)).not.toContain(created.secret);
  });

  it('URL bloqueada por SSRF vira BadRequest', async () => {
    const { service } = setup();
    await expect(
      service.createEndpoint('admin-1', {
        url: 'https://127.0.0.1/hook',
        eventTypes: ['mint.completed'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deactivate e update de endpoint inexistente retornam 404', async () => {
    const { repository, service } = setup();
    repository.deactivateEndpoint.mockResolvedValue(null);
    repository.updateEndpoint.mockResolvedValue(null);

    await expect(service.deactivateEndpoint('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.updateEndpoint('missing', { active: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('retry só aceita entrega FAILED', async () => {
    const { repository, service } = setup();
    repository.findDeliveryById.mockResolvedValue(
      makeDelivery({ status: 'DELIVERED' }),
    );

    await expect(service.retryDelivery('d1', 'key')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('retry de entrega FAILED reenfileira com jobId derivado da chave', async () => {
    const disposal = makeDelivery();
    const { repository, producer, service } = setup();
    repository.findDeliveryById.mockResolvedValue(disposal);

    await service.retryDelivery(disposal.id, 'idem-1');

    expect(producer.enqueue).toHaveBeenCalledWith(
      QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
      WEBHOOK_DELIVER_JOB,
      { deliveryId: disposal.id },
      {
        jobId: deterministicJobId(
          QUEUE_NAMES.WEBHOOKS_NOTIFICATIONS,
          WEBHOOK_DELIVER_JOB,
          disposal.id,
          'manual-idem-1',
        ),
      },
    );
    expect(repository.updateDelivery).toHaveBeenCalledWith(
      disposal.id,
      expect.objectContaining({ status: 'PENDING', lastError: null }),
    );
  });
});
