import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import type { UserNotification } from '../db/schema/user-notifications.schema';

function makeNotification(
  overrides: Partial<UserNotification> = {},
): UserNotification {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    userId: 'user-1',
    type: 'mint.completed',
    payload: { amount: '0.00000001', eventId: 'evt-1' },
    readAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('NotificationsService', () => {
  it('lista apenas as notificações do próprio usuário', async () => {
    const repository = {
      listByUser: jest.fn().mockResolvedValue([makeNotification()]),
      markRead: jest.fn(),
    };
    const service = new NotificationsService(repository as never);

    await service.listByUser('user-1', 10, 0);

    expect(repository.listByUser).toHaveBeenCalledWith('user-1', 10, 0);
  });

  it('marcar notificação de outro usuário retorna 404', async () => {
    const repository = {
      listByUser: jest.fn(),
      markRead: jest.fn().mockResolvedValue(null),
    };
    const service = new NotificationsService(repository as never);

    await expect(service.markRead('user-2', 'n1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repository.markRead).toHaveBeenCalledWith('n1', 'user-2');
  });

  it('marca como lida quando pertence ao usuário', async () => {
    const notification = makeNotification({ readAt: new Date() });
    const repository = {
      listByUser: jest.fn(),
      markRead: jest.fn().mockResolvedValue(notification),
    };
    const service = new NotificationsService(repository as never);

    await expect(service.markRead('user-1', 'n1')).resolves.toEqual(
      notification,
    );
  });
});
