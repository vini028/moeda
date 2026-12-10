import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { LedgerModule } from '../ledger/ledger.module';
import { OutboxModule } from '../outbox/outbox.module';
import { QueuesModule } from '../queues/queues.module';
import { UsersModule } from '../users/users.module';
import { ReconciliationHandler } from './handlers/reconciliation.handler';
import { ReconciliationProcessor } from './processors/reconciliation.processor';
import { ReconciliationController } from './reconciliation.controller';
import { ReconciliationScheduler } from './reconciliation.scheduler';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationRepository } from './repository/reconciliation.repository';

@Module({
  imports: [
    LedgerModule,
    OutboxModule,
    QueuesModule,
    UsersModule,
    JwtConfigModule,
  ],
  controllers: [ReconciliationController],
  providers: [
    ReconciliationRepository,
    ReconciliationService,
    ReconciliationHandler,
    ReconciliationProcessor,
    ReconciliationScheduler,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [ReconciliationRepository, ReconciliationService],
})
export class ReconciliationModule {}
