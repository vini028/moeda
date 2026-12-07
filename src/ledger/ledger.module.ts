import { Module } from '@nestjs/common';
import { JwtConfigModule } from '../guard/jwt-config.module';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { UsersModule } from '../users/users.module';
import { LedgerAuditController } from './ledger-audit.controller';
import { LedgerAuditService } from './ledger-audit.service';
import { LedgerService } from './ledger.service';
import { LedgerAuditRepository } from './repository/ledger-audit.repository';
import { LedgerRepository } from './repository/ledger.repository';

@Module({
  imports: [UsersModule, JwtConfigModule],
  controllers: [LedgerAuditController],
  providers: [
    LedgerRepository,
    LedgerService,
    LedgerAuditRepository,
    LedgerAuditService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    LedgerRepository,
    LedgerService,
    LedgerAuditRepository,
    LedgerAuditService,
  ],
})
export class LedgerModule {}
