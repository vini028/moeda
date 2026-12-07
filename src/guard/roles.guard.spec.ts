import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import type { AuthRequestUser } from './jwt-auth.guard';

function buildContext(user?: Partial<AuthRequestUser>) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as Parameters<RolesGuard['canActivate']>[0];
}

describe('RolesGuard', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let guard: RolesGuard;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    guard = new RolesGuard(reflector as unknown as Reflector);
  });

  it('allows public routes that declare no roles', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);

    expect(guard.canActivate(buildContext())).toBe(true);
  });

  it('allows a user whose role is required', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);

    expect(guard.canActivate(buildContext({ role: 'admin' }))).toBe(true);
  });

  it('rejects a client on an admin-only route', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);

    expect(() => guard.canActivate(buildContext({ role: 'client' }))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects unauthenticated requests when a role is required', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);

    expect(() => guard.canActivate(buildContext())).toThrow(ForbiddenException);
  });

  it('reads metadata from handler and controller', () => {
    reflector.getAllAndOverride.mockReturnValue([]);

    guard.canActivate(buildContext());

    expect(reflector.getAllAndOverride).toHaveBeenCalledWith('roles', [
      expect.any(Function),
      expect.any(Function),
    ]);
  });
});
