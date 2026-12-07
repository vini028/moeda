import { Test, TestingModule } from '@nestjs/testing';
import { UserDeletionScheduler } from './user-deletion.scheduler';
import { UsersService } from './users.service';

describe('UserDeletionScheduler', () => {
  let scheduler: UserDeletionScheduler;
  let usersService: { purgeExpiredDeletions: jest.Mock };

  beforeEach(async () => {
    usersService = {
      purgeExpiredDeletions: jest
        .fn()
        .mockResolvedValue({ purged: [], skipped: [] }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserDeletionScheduler,
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    scheduler = module.get(UserDeletionScheduler);
  });

  it('delegates the purge to UsersService', async () => {
    usersService.purgeExpiredDeletions.mockResolvedValueOnce({
      purged: ['user-1'],
      skipped: ['user-2'],
    });

    await scheduler.purgeExpiredDeletions();

    expect(usersService.purgeExpiredDeletions).toHaveBeenCalledTimes(1);
  });
});
