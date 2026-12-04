import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountsRepository } from './repository/accounts.repository';
import { CreateAccountDto } from './dto/create-account.dto';

@Injectable()
export class AccountsService {
  constructor(private readonly accountsRepository: AccountsRepository) {}

  async create(currentUserId: string, data: CreateAccountDto) {
    try {
      return await this.accountsRepository.create({
        userId: currentUserId,
        currency: data.currency,
      });
    } catch (err: unknown) {
      const pgErr = err as { code?: string; cause?: { code?: string } };
      if (pgErr?.code === '23505' || pgErr?.cause?.code === '23505') {
        throw new ConflictException('Conta já existente para este usuário e moeda');
      }
      throw err;
    }
  }

  findMine(currentUserId: string) {
    return this.accountsRepository.findByUserId(currentUserId);
  }

  async findOneForUser(accountId: string, currentUserId: string) {
    const account = await this.accountsRepository.findById(accountId);
    if (!account) {
      throw new NotFoundException(`Conta ${accountId} não encontrada`);
    }
    if (account.userId !== currentUserId) {
      throw new ForbiddenException('Você não tem permissão para acessar esta conta');
    }
    return account;
  }

  async getBalanceForUser(accountId: string, currentUserId: string) {
    const account = await this.findOneForUser(accountId, currentUserId);
    return {
      accountId: account.id,
      userId: account.userId,
      currency: account.currency,
      balance: account.balance,
      status: account.status,
    };
  }
}