import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { AccountsRepository } from './repository/accounts.repository';
import { UsersModule } from '../users/users.module';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { LedgerModule } from '../ledger/ledger.module';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { OutboxModule } from '../outbox/outbox.module';

@Module({
  imports: [
    UsersModule,
    JwtConfigModule,
    LedgerModule,
    IdempotencyModule,
    OutboxModule,
  ],
  controllers: [AccountsController],
  providers: [AccountsRepository, AccountsService, JwtAuthGuard, RolesGuard],
  exports: [AccountsRepository, AccountsService],
})
export class AccountsModule {}
