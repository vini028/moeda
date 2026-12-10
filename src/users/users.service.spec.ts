import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UsersService, DELETION_GRACE_PERIOD_DAYS } from './users.service';
import { UsersRepository } from './repository/users.repository';
import { OutboxService } from '../outbox/outbox.service';
import type { AuthRequestUser } from '../guard/jwt-auth.guard';

jest.mock('bcrypt', () => ({
  hash: jest.fn(),
  compare: jest.fn(),
}));

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const MISSING_ID = '123e4567-e89b-12d3-a456-426614174000';
const HASH = '$2b$10$hashedpassword';

const publicUser = {
  id: USER_ID,
  name: 'Test User',
  email: 'test@example.com',
  role: 'client' as const,
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const withHash = {
  ...publicUser,
  passwordHash: HASH,
  deletionScheduledAt: null,
  deletedAt: null,
};

const clientActor: AuthRequestUser = {
  id: USER_ID,
  email: 'test@example.com',
  role: 'client',
  status: 'ACTIVE',
};

const adminActor: AuthRequestUser = {
  id: OTHER_USER_ID,
  email: 'admin@moeda.test',
  role: 'admin',
  status: 'ACTIVE',
};

describe('UsersService', () => {
  let service: UsersService;
  let repository: {
    findAll: jest.Mock;
    findById: jest.Mock;
    findByIdWithHash: jest.Mock;
    update: jest.Mock;
    deactivate: jest.Mock;
    reactivate: jest.Mock;
    requestDeletion: jest.Mock;
    requestDeletionInTransaction: jest.Mock;
    transaction: jest.Mock;
    purgeExpiredDeletions: jest.Mock;
  };
  let outbox: { record: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    (bcrypt.hash as jest.Mock).mockResolvedValue(HASH);
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);

    repository = {
      findAll: jest.fn().mockResolvedValue([publicUser]),
      findById: jest.fn().mockResolvedValue(publicUser),
      findByIdWithHash: jest.fn().mockResolvedValue(withHash),
      update: jest.fn().mockResolvedValue(publicUser),
      deactivate: jest
        .fn()
        .mockResolvedValue({ ...publicUser, status: 'DISABLED' }),
      reactivate: jest.fn().mockResolvedValue(publicUser),
      requestDeletion: jest
        .fn()
        .mockResolvedValue({ ...publicUser, status: 'PENDING_DELETION' }),
      requestDeletionInTransaction: jest
        .fn()
        .mockResolvedValue({ ...publicUser, status: 'PENDING_DELETION' }),
      transaction: jest.fn(async (callback: (tx: unknown) => unknown) =>
        callback({}),
      ),
      purgeExpiredDeletions: jest
        .fn()
        .mockResolvedValue({ purged: [USER_ID], skipped: [] }),
    };
    outbox = { record: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: UsersRepository, useValue: repository },
        { provide: OutboxService, useValue: outbox },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  describe('findAll', () => {
    it('forwards pagination and returns public users without passwordHash', async () => {
      const result = await service.findAll({ limit: 10, offset: 5 });

      expect(repository.findAll).toHaveBeenCalledWith(10, 5);
      expect(result).toEqual([publicUser]);
      expect(result[0]).not.toHaveProperty('passwordHash');
    });
  });

  describe('findOne', () => {
    it('allows an admin to read any user', async () => {
      const result = await service.findOne(adminActor, USER_ID);

      expect(repository.findById).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual(publicUser);
    });

    it('allows a client to read their own record', async () => {
      await service.findOne(clientActor, USER_ID);

      expect(repository.findById).toHaveBeenCalledWith(USER_ID);
    });

    it('hides another user from a client with NotFound', async () => {
      await expect(
        service.findOne(clientActor, OTHER_USER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.findById).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for an unknown UUID', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.findOne(adminActor, MISSING_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('findMe', () => {
    it('returns the authenticated user', async () => {
      const result = await service.findMe(clientActor);

      expect(repository.findById).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual(publicUser);
    });

    it('throws NotFoundException when the session user no longer exists', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(service.findMe(clientActor)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update as client', () => {
    it('updates the e-mail after validating the current password', async () => {
      const result = await service.update(clientActor, USER_ID, {
        email: 'new@example.com',
        currentPassword: 'current-password',
      });

      expect(bcrypt.compare).toHaveBeenCalledWith(
        'current-password',
        withHash.passwordHash,
      );
      expect(repository.update).toHaveBeenCalledWith(USER_ID, {
        email: 'new@example.com',
      });
      expect(result).toEqual(publicUser);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('hashes a new password before persisting it', async () => {
      await service.update(clientActor, USER_ID, {
        password: 'newpassword123',
        currentPassword: 'current-password',
      });

      expect(bcrypt.hash).toHaveBeenCalledWith('newpassword123', 10);
      expect(repository.update).toHaveBeenCalledWith(USER_ID, {
        passwordHash: HASH,
        passwordChangedAt: expect.any(Date),
      });
    });

    it('rejects a wrong current password', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(false);

      await expect(
        service.update(clientActor, USER_ID, {
          email: 'new@example.com',
          currentPassword: 'wrong-password',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('hides updates to another user with NotFound', async () => {
      await expect(
        service.update(clientActor, OTHER_USER_ID, {
          email: 'new@example.com',
          currentPassword: 'current-password',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('rejects admin-only or unknown fields through the strict schema', async () => {
      await expect(
        service.update(clientActor, USER_ID, {
          name: 'Renomeado',
          currentPassword: 'current-password',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(repository.update).not.toHaveBeenCalled();
    });

    it('requires at least one change besides the current password', async () => {
      await expect(
        service.update(clientActor, USER_ID, {
          currentPassword: 'current-password',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('update as admin', () => {
    it('deactivates a user when status is DISABLED', async () => {
      const result = await service.update(adminActor, USER_ID, {
        status: 'DISABLED',
      });

      expect(repository.deactivate).toHaveBeenCalledWith(USER_ID);
      expect(result).toMatchObject({ status: 'DISABLED' });
    });

    it('reactivates a user when status is ACTIVE', async () => {
      await service.update(adminActor, USER_ID, { status: 'ACTIVE' });

      expect(repository.reactivate).toHaveBeenCalledWith(USER_ID);
    });

    it('reactivates a user that was pending deletion', async () => {
      repository.findById.mockResolvedValueOnce({
        ...publicUser,
        status: 'PENDING_DELETION',
      });

      await service.update(adminActor, USER_ID, { status: 'ACTIVE' });

      expect(repository.reactivate).toHaveBeenCalledWith(USER_ID);
    });

    it('refuses to disable a user pending deletion', async () => {
      repository.findById.mockResolvedValueOnce({
        ...publicUser,
        status: 'PENDING_DELETION',
      });

      await expect(
        service.update(adminActor, USER_ID, { status: 'DISABLED' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses to change an already deleted user', async () => {
      repository.findById.mockResolvedValueOnce({
        ...publicUser,
        status: 'DELETED',
      });

      await expect(
        service.update(adminActor, USER_ID, { status: 'ACTIVE' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses to let an admin change their own status', async () => {
      await expect(
        service.update(adminActor, adminActor.id, { status: 'DISABLED' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects unknown statuses through the strict schema', async () => {
      await expect(
        service.update(adminActor, USER_ID, { status: 'PENDING_DELETION' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFoundException for an unknown UUID', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(
        service.update(adminActor, MISSING_ID, { status: 'DISABLED' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('requestDeletion', () => {
    it('schedules deletion 30 days ahead for an active user', async () => {
      const before = Date.now();
      const result = await service.requestDeletion(clientActor, {
        password: 'current-password',
      });
      const after = Date.now();

      expect(bcrypt.compare).toHaveBeenCalledWith(
        'current-password',
        withHash.passwordHash,
      );
      expect(repository.requestDeletionInTransaction).toHaveBeenCalledTimes(1);
      const [, scheduledAt] = repository.requestDeletionInTransaction.mock
        .calls[0] as [string, Date];
      expect(scheduledAt.getTime()).toBeGreaterThanOrEqual(
        before + DELETION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000,
      );
      expect(scheduledAt.getTime()).toBeLessThanOrEqual(
        after + DELETION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000,
      );
      expect(result).toMatchObject({ status: 'PENDING_DELETION' });
    });

    it('rejects a wrong password', async () => {
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(false);

      await expect(
        service.requestDeletion(clientActor, { password: 'wrong-password' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(repository.requestDeletionInTransaction).not.toHaveBeenCalled();
    });

    it('rejects deletion for a non-active user', async () => {
      repository.findByIdWithHash.mockResolvedValueOnce({
        ...withHash,
        status: 'DISABLED',
      });

      await expect(
        service.requestDeletion(clientActor, { password: 'current-password' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(repository.requestDeletionInTransaction).not.toHaveBeenCalled();
    });

    it('throws NotFoundException for an unknown user', async () => {
      repository.findByIdWithHash.mockResolvedValueOnce(null);

      await expect(
        service.requestDeletion(clientActor, { password: 'current-password' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('purgeExpiredDeletions', () => {
    it('hashes an unusable password and delegates to the repository', async () => {
      const now = new Date('2027-01-01T00:00:00.000Z');

      const result = await service.purgeExpiredDeletions(now);

      expect(bcrypt.hash).toHaveBeenCalledTimes(1);
      expect(repository.purgeExpiredDeletions).toHaveBeenCalledWith(now, HASH);
      expect(result).toEqual({ purged: [USER_ID], skipped: [] });
    });
  });
});
