import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import {
  CreateUserRecordInput,
  UsersRepository,
} from '../users/repository/users.repository';

jest.mock('bcrypt', () => ({
  compare: jest.fn(),
  hash: jest.fn(),
}));

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const OTHER_USER_ID = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const PASSWORD_HASH = '$2b$10$dummyhashforusertest';

const publicUser = {
  id: USER_ID,
  name: 'John Doe',
  email: 'john@example.com',
  role: 'client' as const,
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const userWithHash = {
  ...publicUser,
  passwordHash: PASSWORD_HASH,
  deletionScheduledAt: null,
  deletedAt: null,
};

describe('AuthService', () => {
  let service: AuthService;
  let usersRepository: {
    create: jest.Mock;
    findByEmailWithHash: jest.Mock;
  };
  let jwtService: { signAsync: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();

    (bcrypt.hash as jest.Mock).mockResolvedValue(PASSWORD_HASH);
    (bcrypt.compare as jest.Mock).mockImplementation(
      async (password: string, hash: string) =>
        password === 'password123' && hash === PASSWORD_HASH,
    );

    usersRepository = {
      create: jest.fn().mockResolvedValue(publicUser),
      findByEmailWithHash: jest.fn().mockResolvedValue(userWithHash),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue('test-access-token'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersRepository, useValue: usersRepository },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('register', () => {
    it('registers a client, hashes the password and returns an access token', async () => {
      const result = await service.register({
        name: 'John Doe',
        email: 'john@example.com',
        password: 'password123',
      });

      expect(usersRepository.create).toHaveBeenCalledTimes(1);
      const payload = usersRepository.create.mock
        .calls[0][0] as CreateUserRecordInput;
      expect(payload).toEqual({
        name: 'John Doe',
        email: 'john@example.com',
        passwordHash: PASSWORD_HASH,
        role: 'client',
      });
      expect(payload).not.toHaveProperty('password');

      expect(result.user).toEqual(publicUser);
      expect(result.user).not.toHaveProperty('passwordHash');
      expect(result.accessToken).toBe('test-access-token');
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: USER_ID,
        email: 'john@example.com',
        role: 'client',
      });
    });

    it('throws ConflictException when the e-mail is already registered (PG 23505)', async () => {
      usersRepository.create.mockRejectedValueOnce(
        Object.assign(new Error('duplicate key'), { code: '23505' }),
      );

      await expect(
        service.register({
          name: 'Jane Doe',
          email: 'john@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('throws ConflictException when the PG error is wrapped in cause', async () => {
      usersRepository.create.mockRejectedValueOnce(
        Object.assign(new Error('query failed'), {
          cause: { code: '23505' },
        }),
      );

      await expect(
        service.register({
          name: 'Jane Doe',
          email: 'john@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rethrows unexpected repository errors', async () => {
      const boom = new Error('database offline');
      usersRepository.create.mockRejectedValueOnce(boom);

      await expect(
        service.register({
          name: 'Jane Doe',
          email: 'jane@example.com',
          password: 'password123',
        }),
      ).rejects.toBe(boom);
    });
  });

  describe('login', () => {
    it('logs in with valid credentials and emits a JWT with id and role', async () => {
      const result = await service.login({
        email: 'john@example.com',
        password: 'password123',
      });

      expect(usersRepository.findByEmailWithHash).toHaveBeenCalledWith(
        'john@example.com',
      );
      expect(bcrypt.compare).toHaveBeenCalledWith(
        'password123',
        userWithHash.passwordHash,
      );
      expect(result.user).toMatchObject({
        id: USER_ID,
        name: 'John Doe',
        email: 'john@example.com',
        role: 'client',
        status: 'ACTIVE',
      });
      expect(result.user).not.toHaveProperty('passwordHash');
      expect(result.accessToken).toBe('test-access-token');
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: USER_ID,
        email: 'john@example.com',
        role: 'client',
      });
    });

    it('runs a dummy bcrypt compare and returns 401 when the e-mail does not exist', async () => {
      usersRepository.findByEmailWithHash.mockResolvedValueOnce(null);

      await expect(
        service.login({
          email: 'nonexistent@example.com',
          password: 'password123',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(bcrypt.compare).toHaveBeenCalledTimes(1);
      const [, hash] = (bcrypt.compare as jest.Mock).mock.calls[0];
      expect(hash).not.toBe(userWithHash.passwordHash);
      expect(typeof hash).toBe('string');
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('throws UnauthorizedException when the password is invalid', async () => {
      await expect(
        service.login({
          email: 'john@example.com',
          password: 'wrongpassword',
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it.each([
      ['DISABLED', 'Conta desativada. Entre em contato com o administrador.'],
      [
        'PENDING_DELETION',
        'Conta agendada para exclusão. Reative a conta para continuar.',
      ],
      ['DELETED', 'Conta removida.'],
    ] as const)(
      'throws ForbiddenException when the user status is %s',
      async (status, message) => {
        usersRepository.findByEmailWithHash.mockResolvedValueOnce({
          ...userWithHash,
          status,
        });

        await expect(
          service.login({ email: 'john@example.com', password: 'password123' }),
        ).rejects.toMatchObject({
          constructor: ForbiddenException,
          message,
        });
        expect(jwtService.signAsync).not.toHaveBeenCalled();
      },
    );

    it('preserves the UUID id of a different user in the signed token', async () => {
      usersRepository.findByEmailWithHash.mockResolvedValueOnce({
        id: OTHER_USER_ID,
        name: 'Other User',
        email: 'other@example.com',
        role: 'admin',
        status: 'ACTIVE',
        passwordHash: PASSWORD_HASH,
        deletionScheduledAt: null,
        deletedAt: null,
        createdAt: new Date(),
      });

      const result = await service.login({
        email: 'other@example.com',
        password: 'password123',
      });

      expect(result.user.id).toBe(OTHER_USER_ID);
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: OTHER_USER_ID,
        email: 'other@example.com',
        role: 'admin',
      });
    });
  });
});
