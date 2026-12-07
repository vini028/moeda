import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwt-auth.guard';
import { UsersRepository } from '../users/repository/users.repository';

const USER_ID = '550e8400-e29b-41d4-a716-446655440000';
const JWT_SECRET = 'test-only-jwt-secret';

const activeUser = {
  id: USER_ID,
  name: 'Test User',
  email: 'test@example.com',
  role: 'client' as const,
  status: 'ACTIVE' as const,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

interface FakeRequest {
  headers: Record<string, string | undefined>;
  user?: { id: string; email: string; role: string; status: string };
}

function buildContext(request: FakeRequest) {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as Parameters<JwtAuthGuard['canActivate']>[0];
}

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let jwtService: { verifyAsync: jest.Mock };
  let usersRepository: { findByIdForAuth: jest.Mock };
  const originalSecret = process.env.JWT_SECRET;

  beforeEach(async () => {
    process.env.JWT_SECRET = JWT_SECRET;

    jwtService = {
      verifyAsync: jest.fn().mockImplementation(async (token: string) => {
        if (token === 'valid-token') {
          return { sub: USER_ID, email: 'test@example.com', role: 'client' };
        }
        throw new Error('invalid token');
      }),
    };

    usersRepository = {
      findByIdForAuth: jest.fn().mockResolvedValue({
        id: USER_ID,
        email: 'test@example.com',
        role: 'client' as const,
        status: 'ACTIVE' as const,
        passwordChangedAt: new Date('2026-01-01T00:00:00.000Z'),
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        { provide: JwtService, useValue: jwtService },
        { provide: UsersRepository, useValue: usersRepository },
      ],
    }).compile();

    guard = module.get<JwtAuthGuard>(JwtAuthGuard);
  });

  afterAll(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalSecret;
    }
  });

  describe('canActivate', () => {
    it('throws UnauthorizedException when the authorization header is absent', async () => {
      await expect(
        guard.canActivate(buildContext({ headers: {} })),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('throws UnauthorizedException when the header is malformed', async () => {
      await expect(
        guard.canActivate(
          buildContext({ headers: { authorization: 'InvalidToken' } }),
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('throws UnauthorizedException when the Bearer token is invalid', async () => {
      await expect(
        guard.canActivate(
          buildContext({ headers: { authorization: 'Bearer invalid-token' } }),
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('verifies the token with JWT_SECRET', async () => {
      await guard.canActivate(
        buildContext({ headers: { authorization: 'Bearer valid-token' } }),
      );

      expect(jwtService.verifyAsync).toHaveBeenCalledWith('valid-token', {
        secret: JWT_SECRET,
      });
    });

    it('reloads the user from the database instead of trusting token claims', async () => {
      await guard.canActivate(
        buildContext({ headers: { authorization: 'Bearer valid-token' } }),
      );

      expect(usersRepository.findByIdForAuth).toHaveBeenCalledWith(USER_ID);
    });

    it('populates request.user with the fresh database role and status', async () => {
      const request: FakeRequest = {
        headers: { authorization: 'Bearer valid-token' },
      };

      const result = await guard.canActivate(buildContext(request));

      expect(result).toBe(true);
      expect(request.user).toEqual({
        id: USER_ID,
        email: 'test@example.com',
        role: 'client',
        status: 'ACTIVE',
      });
    });

    it('throws UnauthorizedException when the token subject no longer exists', async () => {
      usersRepository.findByIdForAuth.mockResolvedValueOnce(null);

      await expect(
        guard.canActivate(
          buildContext({ headers: { authorization: 'Bearer valid-token' } }),
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it.each(['DISABLED', 'PENDING_DELETION', 'DELETED'] as const)(
      'throws ForbiddenException for a %s user even with a valid token',
      async (status) => {
        usersRepository.findByIdForAuth.mockResolvedValueOnce({
          ...activeUser,
          status,
        });

        await expect(
          guard.canActivate(
            buildContext({ headers: { authorization: 'Bearer valid-token' } }),
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);
      },
    );
  });
});