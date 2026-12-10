import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { LedgerModule } from '../ledger/ledger.module';
import { OutboxModule } from '../outbox/outbox.module';
import { ReservesModule } from '../reserves/reserves.module';
import { SettlementsModule } from '../settlements/settlements.module';
import { UsersModule } from '../users/users.module';
import { IssuanceController } from './issuance.controller';
import { IssuanceService } from './issuance.service';

@Module({
  imports: [
    AccountsModule,
    LedgerModule,
    ReservesModule,
    IdempotencyModule,
    UsersModule,
    OutboxModule,
    SettlementsModule,
    JwtConfigModule,
  ],
  controllers: [IssuanceController],
  providers: [IssuanceService, JwtAuthGuard, RolesGuard],
  exports: [IssuanceService],
})
export class IssuanceModule {}
