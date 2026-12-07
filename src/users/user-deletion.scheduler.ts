import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DELETION_GRACE_PERIOD_DAYS, UsersService } from './users.service';

/**
 * Runs the anonymization job for users whose 30-day grace period has elapsed.
 * The job is idempotent: only PENDING_DELETION users past their scheduled date
 * are considered, and users that still hold funds are skipped.
 */
@Injectable()
export class UserDeletionScheduler {
  private readonly logger = new Logger(UserDeletionScheduler.name);

  constructor(private readonly usersService: UsersService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, {
    name: 'purge-expired-deletions',
  })
  async purgeExpiredDeletions(): Promise<void> {
    const result = await this.usersService.purgeExpiredDeletions();

    if (result.purged.length > 0) {
      this.logger.log(
        `Purga de exclusões (${DELETION_GRACE_PERIOD_DAYS} dias): ${result.purged.length} conta(s) anonimizada(s).`,
      );
    }
    if (result.skipped.length > 0) {
      this.logger.warn(
        `Purga de exclusões: ${result.skipped.length} conta(s) ignorada(s) por saldo remanescente.`,
      );
    }
  }
}
