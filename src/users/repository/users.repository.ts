import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { users } from '../../db/schema/users.schema';

export const publicUserColumns = {
  id: users.id,
  name: users.name,
  email: users.email,
  createdAt: users.createdAt,
};

export interface CreateUserRecordInput {
  name: string;
  email: string;
  passwordHash: string;
}

export interface UpdateUserRecordInput {
  name?: string;
  email?: string;
  passwordHash?: string;
}

@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  findAll() {
    return this.db.select(publicUserColumns).from(users);
  }

  async findById(id: string) {
    const [user] = await this.db
      .select(publicUserColumns)
      .from(users)
      .where(eq(users.id, id));

    return user ?? null;
  }

  async findByEmailWithHash(email: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email));

    return user ?? null;
  }

  async create(data: CreateUserRecordInput) {
    const [created] = await this.db
      .insert(users)
      .values(data)
      .returning(publicUserColumns);

    return created;
  }

  async update(id: string, data: UpdateUserRecordInput) {
    const [updated] = await this.db
      .update(users)
      .set(data)
      .where(eq(users.id, id))
      .returning(publicUserColumns);

    return updated ?? null;
  }

  async remove(id: string) {
    const [deleted] = await this.db
      .delete(users)
      .where(eq(users.id, id))
      .returning({ id: users.id });

    return deleted ?? null;
  }
}