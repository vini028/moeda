import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { IdempotencyModule } from '../common/idempotency/idempotency.module';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { OutboxModule } from '../outbox/outbox.module';
import { QueuesModule } from '../queues/queues.module';
import { ReservesModule } from '../reserves/reserves.module';
import { UsersModule } from '../users/users.module';
import {
  FakePayoutGateway,
  FakeSettlementGateway,
} from './gateways/fake-gateways';
import {
  PayoutGateway,
  SettlementGateway,
} from './gateways/gateway.interfaces';
import { BurnPayoutHandler } from './handlers/burn-payout.handler';
import { MintSettlementHandler } from './handlers/mint-settlement.handler';
import { BurnPayoutProcessor } from './processors/burn-payout.processor';
import { MintSettlementProcessor } from './processors/mint-settlement.processor';
import { SettlementsRepository } from './repository/settlements.repository';
import { SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

/**
 * Settlements own the external leg of mint/burn. The gateway boundary is bound
 * to the fake implementation unless a real provider is wired later; tests can
 * override the abstract classes with failing-N-times doubles.
 */
@Module({
  imports: [
    AccountsModule,
    ReservesModule,
    IdempotencyModule,
    UsersModule,
    OutboxModule,
    QueuesModule,
    JwtConfigModule,
  ],
  controllers: [SettlementsController],
  providers: [
    SettlementsRepository,
    SettlementsService,
    MintSettlementHandler,
    BurnPayoutHandler,
    MintSettlementProcessor,
    BurnPayoutProcessor,
    { provide: SettlementGateway, useClass: FakeSettlementGateway },
    { provide: PayoutGateway, useClass: FakePayoutGateway },
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [SettlementsRepository, SettlementsService],
})
export class SettlementsModule {}
