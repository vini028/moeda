import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { accounts } from '../db/schema/accounts.schema';
import { users } from '../db/schema/users.schema';

@Injectable()
export class AccountsService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
  ) {}

  async create(data: { userId: number; currency?: string }) {
    const [user] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, data.userId));

    if (!user) {
      throw new NotFoundException(`Usuário ${data.userId} não encontrado`);
    }

    const [created] = await this.db
      .insert(accounts)
      .values({
        userId: data.userId,
        currency: data.currency ?? 'STBC',
      })
      .returning();

    return created;
  }

  async findOne(id: number) {
    const [account] = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.id, id));

    if (!account) {
      throw new NotFoundException(`Conta ${id} não encontrada`);
    }

    return account;
  }

  async getBalance(id: number) {
    const account = await this.findOne(id);

    return {
      accountId: account.id,
      userId: account.userId,
      currency: account.currency,
      balance: account.balance,
      status: account.status,
    };
  }

  findByUserId(userId: number) {
    return this.db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, userId));
  }
}