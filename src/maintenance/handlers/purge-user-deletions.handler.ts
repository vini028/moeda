import { Injectable, Logger } from '@nestjs/common';
import { JobContext } from '../../queues/queue-handler.registry';
import {
  DELETION_GRACE_PERIOD_DAYS,
  UsersService,
} from '../../users/users.service';

/**
 * Anonymizes users whose grace period elapsed. Delegates the actual work to
 * UsersService so the job and the service share the same idempotent rules.
 */
@Injectable()
export class PurgeUserDeletionsHandler {
  private readonly logger = new Logger(PurgeUserDeletionsHandler.name);

  constructor(private readonly usersService: UsersService) {}

  async handle(
    _data: Record<string, unknown>,
    _context: JobContext,
  ): Promise<void> {
    const result = await this.usersService.purgeExpiredDeletions(new Date());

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
