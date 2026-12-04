import { Test, TestingModule } from '@nestjs/testing';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { AccountsRepository } from './repository/accounts.repository';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const ACCOUNT_ID = '7f1f8c2e-9a4b-4c51-8e0d-2b7c9a1d3f60';
const MISSING_ID = '123e4567-e89b-12d3-a456-426614174000';

const account = {
  id: ACCOUNT_ID,
  userId: USER_ID,
  currency: 'STBC',
  balance: '0',
  status: 'ACTIVE',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('AccountsService', () => {
  let service: AccountsService;
  let repository: {
    create: jest.Mock;
    findById: jest.Mock;
    findByUserId: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    repository = {
      create: jest.fn().mockResolvedValue(account),
      findById: jest.fn().mockResolvedValue(account),
      findByUserId: jest.fn().mockResolvedValue([account]),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AccountsService,
        { provide: AccountsRepository, useValue: repository },
      ],
    }).compile();

    service = module.get<AccountsService>(AccountsService);
  });

  describe('create', () => {
    it('creates an account bound to the authenticated user UUID', async () => {
      const result = await service.create(USER_ID, { currency: 'STBC' });

      expect(repository.create).toHaveBeenCalledWith({
        userId: USER_ID,
        currency: 'STBC',
      });
      expect(result).toEqual(account);
    });

    it('throws ConflictException when the user already has the currency (PG 23505)', async () => {
      repository.create.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(
        service.create(USER_ID, { currency: 'STBC' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('findMine', () => {
    it('lists only accounts of the authenticated user UUID', async () => {
      const result = await service.findMine(USER_ID);

      expect(repository.findByUserId).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual([account]);
    });
  });

  describe('findOneForUser', () => {
    it('returns the account when it belongs to the current user', async () => {
      const result = await service.findOneForUser(ACCOUNT_ID, USER_ID);

      expect(repository.findById).toHaveBeenCalledWith(ACCOUNT_ID);
      expect(result).toEqual(account);
    });

    it('throws NotFoundException when the account does not exist', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.findOneForUser(MISSING_ID, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ForbiddenException when the account belongs to another user', async () => {
      await expect(
        service.findOneForUser(ACCOUNT_ID, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('getBalanceForUser', () => {
    it('returns the balance projection for the owner', async () => {
      const result = await service.getBalanceForUser(ACCOUNT_ID, USER_ID);

      expect(result).toEqual({
        accountId: ACCOUNT_ID,
        userId: USER_ID,
        currency: 'STBC',
        balance: '0',
        status: 'ACTIVE',
      });
    });

    it('throws ForbiddenException when the balance is requested by another user', async () => {
      await expect(
        service.getBalanceForUser(ACCOUNT_ID, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('throws NotFoundException for an unknown account UUID', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.getBalanceForUser(MISSING_ID, USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
