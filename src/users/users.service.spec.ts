import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UsersService } from './users.service';
import { UsersRepository } from './repository/users.repository';

jest.mock('bcrypt', () => ({
  hash: jest.fn(),
}));

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const MISSING_ID = '123e4567-e89b-12d3-a456-426614174000';

const publicUser = {
  id: USER_ID,
  name: 'Test User',
  email: 'test@example.com',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('UsersService', () => {
  let service: UsersService;
  let repository: {
    findAll: jest.Mock;
    findById: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    remove: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    (bcrypt.hash as jest.Mock).mockResolvedValue('$2b$10$hashedpassword');

    repository = {
      findAll: jest.fn().mockResolvedValue([publicUser]),
      findById: jest.fn().mockResolvedValue(publicUser),
      create: jest.fn().mockResolvedValue(publicUser),
      update: jest.fn().mockResolvedValue(publicUser),
      remove: jest.fn().mockResolvedValue({ id: USER_ID }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: UsersRepository, useValue: repository },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  describe('findAll', () => {
    it('returns the public user collection without passwordHash', async () => {
      const result = await service.findAll();

      expect(repository.findAll).toHaveBeenCalledTimes(1);
      expect(result).toEqual([publicUser]);
      expect(result[0]).not.toHaveProperty('passwordHash');
    });
  });

  describe('findOne', () => {
    it('returns a user by UUID without passwordHash', async () => {
      const result = await service.findOne(USER_ID);

      expect(repository.findById).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual(publicUser);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('throws NotFoundException for an unknown UUID', async () => {
      repository.findById.mockResolvedValueOnce(null);

      await expect(service.findOne(MISSING_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('create', () => {
    it('hashes the password and returns a user without passwordHash', async () => {
      const result = await service.create({
        name: 'New User',
        email: 'new@example.com',
        password: 'password123',
      });

      expect(bcrypt.hash).toHaveBeenCalledWith('password123', 10);
      expect(repository.create).toHaveBeenCalledWith({
        name: 'New User',
        email: 'new@example.com',
        passwordHash: '$2b$10$hashedpassword',
      });
      expect(result).toEqual(publicUser);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('throws ConflictException on duplicate e-mail (PG 23505)', async () => {
      repository.create.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(
        service.create({
          name: 'Another User',
          email: 'test@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws ConflictException when the PG error is wrapped in cause', async () => {
      repository.create.mockRejectedValueOnce(
        Object.assign(new Error('query failed'), {
          cause: { code: '23505' },
        }),
      );

      await expect(
        service.create({
          name: 'Another User',
          email: 'test@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('update', () => {
    it('updates only the provided fields and hides passwordHash', async () => {
      const result = await service.update(USER_ID, { name: 'Updated User' });

      expect(bcrypt.hash).not.toHaveBeenCalled();
      expect(repository.update).toHaveBeenCalledWith(USER_ID, {
        name: 'Updated User',
      });
      expect(result).toEqual(publicUser);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('hashes a new password before persisting it', async () => {
      await service.update(USER_ID, { password: 'newpassword123' });

      expect(bcrypt.hash).toHaveBeenCalledWith('newpassword123', 10);
      expect(repository.update).toHaveBeenCalledWith(USER_ID, {
        passwordHash: '$2b$10$hashedpassword',
      });
    });

    it('throws NotFoundException for an unknown UUID', async () => {
      repository.update.mockResolvedValueOnce(null);

      await expect(
        service.update(MISSING_ID, { name: 'Ghost' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws ConflictException on duplicate e-mail during update', async () => {
      repository.update.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(
        service.update(OTHER_USER_ID, { email: 'test@example.com' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('remove', () => {
    it('removes a user by UUID', async () => {
      const result = await service.remove(USER_ID);

      expect(repository.remove).toHaveBeenCalledWith(USER_ID);
      expect(result).toEqual({ deleted: true, id: USER_ID });
    });

    it('throws NotFoundException for an unknown UUID', async () => {
      repository.remove.mockResolvedValueOnce(null);

      await expect(service.remove(MISSING_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});
