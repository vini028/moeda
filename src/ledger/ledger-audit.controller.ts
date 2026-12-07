import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../guard/jwt-auth.guard';
import { RolesGuard } from '../guard/roles.guard';
import { Roles } from '../guard/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { currencySchema } from '../common/validation/field-schemas';
import {
  LedgerAuditResult,
  LedgerAuditService,
} from './ledger-audit.service';

@Controller('ledger/audit')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LedgerAuditController {
  constructor(private readonly ledgerAuditService: LedgerAuditService) {}

  @Get(':currency')
  @Roles('admin')
  getAudit(
    @Param('currency', new ZodValidationPipe(currencySchema)) currency: string,
  ): Promise<LedgerAuditResult> {
    return this.ledgerAuditService.verifyInvariants(currency);
  }
}
