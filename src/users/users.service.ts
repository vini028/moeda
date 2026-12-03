import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { users } from '../db/schema/users.schema';

@Injectable()
export class UsersService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
  ) {}

  findAll() {
    return this.db.select().from(users);
  }

  async findOne(id: number) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, id));

    if (!user) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }

    return user;
  }

  async create(data: { name: string; email: string }) {
    const [created] = await this.db
      .insert(users)
      .values(data)
      .returning();

    return created;
  }

  async update(id: number, data: { name?: string; email?: string }) {
    const [updated] = await this.db
      .update(users)
      .set(data)
      .where(eq(users.id, id))
      .returning();

    if (!updated) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }

    return updated;
  }

  async remove(id: number) {
    const [deleted] = await this.db
      .delete(users)
      .where(eq(users.id, id))
      .returning();

    if (!deleted) {
      throw new NotFoundException(`Usuário ${id} não encontrado`);
    }

    return { deleted: true, id: deleted.id };
  }
}