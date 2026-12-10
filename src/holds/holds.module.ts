import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { LedgerModule } from '../ledger/ledger.module';
import { OutboxModule } from '../outbox/outbox.module';
import { UsersModule } from '../users/users.module';
import { HoldsController } from './holds.controller';
import { HoldsService } from './holds.service';
import { HoldsRepository } from './repository/holds.repository';

@Module({
  imports: [
    AccountsModule,
    LedgerModule,
    IdempotencyModule,
    UsersModule,
    OutboxModule,
    JwtConfigModule,
  ],
  controllers: [HoldsController],
  providers: [HoldsRepository, HoldsService, JwtAuthGuard, RolesGuard],
  exports: [HoldsRepository, HoldsService],
})
export class HoldsModule {}
