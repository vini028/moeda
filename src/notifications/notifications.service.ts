import { Injectable, NotFoundException } from '@nestjs/common';
import { UserNotification } from '../db/schema/user-notifications.schema';
import { NotificationsRepository } from './repository/notifications.repository';

@Injectable()
export class NotificationsService {
  constructor(private readonly repository: NotificationsRepository) {}

  listByUser(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<UserNotification[]> {
    return this.repository.listByUser(userId, limit, offset);
  }

  async markRead(userId: string, id: string): Promise<UserNotification> {
    const notification = await this.repository.markRead(id, userId);
    if (!notification) {
      throw new NotFoundException(`Notificação ${id} não encontrada`);
    }
    return notification;
  }
}
