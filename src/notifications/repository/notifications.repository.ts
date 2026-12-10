import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DbExecutor } from '../../db/db-executor';
import {
  UserNotification,
  userNotifications,
} from '../../db/schema/user-notifications.schema';

export interface InsertNotificationInput {
  userId: string;
  type: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class NotificationsRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  async insert(
    input: InsertNotificationInput,
    executor: DbExecutor = this.db,
  ): Promise<UserNotification | null> {
    const [row] = await executor
      .insert(userNotifications)
      .values({
        userId: input.userId,
        type: input.type,
        payload: input.payload,
      })
      .onConflictDoNothing()
      .returning();

    return row ?? null;
  }

  listByUser(
    userId: string,
    limit: number,
    offset: number,
    executor: DbExecutor = this.db,
  ): Promise<UserNotification[]> {
    return executor
      .select()
      .from(userNotifications)
      .where(eq(userNotifications.userId, userId))
      .orderBy(desc(userNotifications.createdAt), desc(userNotifications.id))
      .limit(limit)
      .offset(offset);
  }

  async markRead(
    id: string,
    userId: string,
    executor: DbExecutor = this.db,
  ): Promise<UserNotification | null> {
    const [row] = await executor
      .update(userNotifications)
      .set({ readAt: sql`now()` })
      .where(
        and(eq(userNotifications.id, id), eq(userNotifications.userId, userId)),
      )
      .returning();

    return row ?? null;
  }
}
